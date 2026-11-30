param(
  [Parameter(Mandatory = $true)]
  [string]$SourceDatabaseId,
  [Parameter(Mandatory = $true)]
  [string]$TargetDatabaseId
)

$ErrorActionPreference = 'Stop'

function Invoke-D1Query([string]$DatabaseId, [string]$Sql) {
  $Sql = [regex]::Replace($Sql, '\s+', ' ').Trim()
  $output = & pnpm --filter web exec cf d1 raw $DatabaseId --sql $Sql
  if ($LASTEXITCODE -ne 0) { throw "D1 query failed (exit $LASTEXITCODE)." }
  $response = ($output -join [Environment]::NewLine) | ConvertFrom-Json
  if (-not $response[0].success) { throw 'D1 returned an unsuccessful query.' }
  return ,$response[0].results.rows
}

function ConvertTo-SqlLiteral($Value) {
  if ($null -eq $Value) { return 'NULL' }
  if ($Value -is [bool]) { return $(if ($Value) { '1' } else { '0' }) }
  if ($Value -is [byte] -or $Value -is [int16] -or $Value -is [int32] -or $Value -is [int64] -or
      $Value -is [single] -or $Value -is [double] -or $Value -is [decimal]) {
    return ([string]$Value).Replace(',', '.')
  }
  $parts = [regex]::Split([string]$Value, '(\r\n|\r|\n)')
  if ($parts.Count -eq 1) { return "'" + $parts[0].Replace("'", "''") + "'" }
  $literalParts = for ($index = 0; $index -lt $parts.Count; $index++) {
    if ($index % 2 -eq 0) {
      "'" + $parts[$index].Replace("'", "''") + "'"
    } elseif ($parts[$index].Length -eq 2) {
      'char(13) || char(10)'
    } elseif ([int][char]$parts[$index] -eq 13) {
      'char(13)'
    } else {
      'char(10)'
    }
  }
  return '(' + ($literalParts -join ' || ') + ')'
}

function Invoke-D1Write([string]$Sql) {
  $null = & pnpm --filter web exec cf d1 raw $TargetDatabaseId --sql $Sql
  if ($LASTEXITCODE -ne 0) { throw "D1 projection write failed (exit $LASTEXITCODE)." }
}

function Import-Rows([string]$Table, [string[]]$Columns, $Rows) {
  if (-not $Rows -or $Rows.Count -eq 0) { return 0 }
  $quotedColumns = $Columns -join ', '
  $mutableColumns = @($Columns | Where-Object { $_ -ne 'id' })
  $updateClause = ($mutableColumns | ForEach-Object { "$_ = excluded.$_" }) -join ', '
  $batchSize = 4
  for ($offset = 0; $offset -lt $Rows.Count; $offset += $batchSize) {
    $last = [Math]::Min($offset + $batchSize - 1, $Rows.Count - 1)
    $batch = @($Rows[$offset..$last])
    $tupleSql = foreach ($row in $batch) {
      '(' + (($row | ForEach-Object { ConvertTo-SqlLiteral $_ }) -join ', ') + ')'
    }
    $insertSql = "INSERT INTO $Table ($quotedColumns) VALUES " + ($tupleSql -join ', ') +
      " ON CONFLICT(id) DO UPDATE SET $updateClause"
    Invoke-D1Write $insertSql
  }
  return $Rows.Count
}

$queries = [ordered]@{
  products = @'
SELECT id, slug, name, category, short_description, description, supply_cost,
       shipping_fee, shipping_bundle_quantity, home_sort_order,
       withdrawal_restriction, visibility, status, created_at
FROM products
WHERE status = 'active' AND visibility <> 'hidden'
ORDER BY home_sort_order, created_at DESC;
'@
  product_options = @'
SELECT o.id, o.product_id, o.name, o.value, o.sort_order
FROM product_options o
JOIN products p ON p.id = o.product_id
WHERE p.status = 'active' AND p.visibility <> 'hidden'
ORDER BY o.product_id, o.sort_order;
'@
  product_images = @'
SELECT i.id, i.product_id, i.storage_path, i.alt_text, i.sort_order, i.role,
       i.width, i.height, i.byte_size, i.mime_type
FROM product_images i
JOIN products p ON p.id = i.product_id
WHERE p.status = 'active' AND p.visibility <> 'hidden'
ORDER BY i.product_id, i.sort_order;
'@
  product_categories = @'
SELECT id, name, parent_id, sort_order, is_active
FROM product_categories
WHERE is_active = 1
ORDER BY sort_order, name;
'@
  store_settings = @'
SELECT id, shipping_cutoff_time, shipping_fee_per_carton,
       shipping_carton_quantity, free_shipping_threshold, hero_headline,
       hero_subheadline, hero_youtube_url, hero_banner_path,
       hero_slide_interval_seconds, site_theme, site_width, site_density
FROM store_settings
WHERE id = 1;
'@
  home_banners = @'
SELECT id, image_path, alt_text, width, height, sort_order, created_at, is_active
FROM home_banners
WHERE is_active = 1
ORDER BY sort_order, created_at;
'@
}

$projection = [ordered]@{}
foreach ($entry in $queries.GetEnumerator()) {
  $projection[$entry.Key] = Invoke-D1Query $SourceDatabaseId $entry.Value
}

# The target contains only public projections; the customer preview Worker binds to it.
# Upsert first so an interrupted source read/write never starts by emptying the current preview.

$counts = [ordered]@{}
$counts.products = Import-Rows 'products' @('id','slug','name','category','short_description','description','supply_cost','shipping_fee','shipping_bundle_quantity','home_sort_order','withdrawal_restriction','visibility','status','created_at') $projection.products
$counts.product_options = Import-Rows 'product_options' @('id','product_id','name','value','sort_order') $projection.product_options
$counts.product_images = Import-Rows 'product_images' @('id','product_id','storage_path','alt_text','sort_order','role','width','height','byte_size','mime_type') $projection.product_images
$counts.product_categories = Import-Rows 'product_categories' @('id','name','parent_id','sort_order','is_active') $projection.product_categories
$counts.store_settings = Import-Rows 'store_settings' @('id','shipping_cutoff_time','shipping_fee_per_carton','shipping_carton_quantity','free_shipping_threshold','hero_headline','hero_subheadline','hero_youtube_url','hero_banner_path','hero_slide_interval_seconds','site_theme','site_width','site_density') $projection.store_settings
$counts.home_banners = Import-Rows 'home_banners' @('id','image_path','alt_text','width','height','sort_order','created_at','is_active') $projection.home_banners

# All source rows have been written. Only now remove stale rows that are no longer public.
# This keeps hidden/retired products from remaining visible after a successful refresh.
$pruneTables = [ordered]@{
  products = 'public_store_products'
  product_options = 'public_store_product_options'
  product_images = 'public_store_product_images'
  product_categories = 'public_store_categories'
  store_settings = 'public_store_settings'
  home_banners = 'public_store_home_banners'
}
foreach ($entry in $pruneTables.GetEnumerator()) {
  $rows = $projection[$entry.Key]
  $ids = @($rows | ForEach-Object { ConvertTo-SqlLiteral $_[0] })
  $predicate = if ($ids.Count -gt 0) { 'id NOT IN (' + ($ids -join ', ') + ')' } else { '1 = 1' }
  Invoke-D1Write "DELETE FROM $($entry.Key) WHERE $predicate;"
}

$verification = [ordered]@{
  products = @{ expected = $projection.products; view = 'public_store_products' }
  product_options = @{ expected = $projection.product_options; view = 'public_store_product_options' }
  product_images = @{ expected = $projection.product_images; view = 'public_store_product_images' }
  product_categories = @{ expected = $projection.product_categories; view = 'public_store_categories' }
  store_settings = @{ expected = $projection.store_settings; view = 'public_store_settings' }
  home_banners = @{ expected = $projection.home_banners; view = 'public_store_home_banners' }
}
foreach ($entry in $verification.GetEnumerator()) {
  $expectedIds = @($entry.Value.expected | ForEach-Object { [string]$_[0] } | Sort-Object)
  $actualRows = Invoke-D1Query $TargetDatabaseId "SELECT id FROM $($entry.Value.view) ORDER BY id;"
  $actualIds = @($actualRows | ForEach-Object { [string]$_[0] } | Sort-Object)
  if (($expectedIds -join '|') -ne ($actualIds -join '|')) {
    throw "Public projection IDs do not match for $($entry.Key)."
  }
  if ($actualIds.Count -ne $counts[$entry.Key]) {
    throw "Public projection row count does not match for $($entry.Key)."
  }
}

[pscustomobject]$counts | ConvertTo-Json -Compress
