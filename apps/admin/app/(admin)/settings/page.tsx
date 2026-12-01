import { CategorySettingsForm, ShippingSettingsForm } from '@/components/settings-forms';
import { loadCategories, loadStoreSettings } from '@/lib/admin-data';

export default async function AdminSettingsPage() {
  const [settings, categoryResult] = await Promise.all([loadStoreSettings(), loadCategories()]);

  return (
    <>
      <div className="admin-heading">
        <div>
          <p className="eyebrow">SETTINGS</p>
          <h1>운영 설정</h1>
          <p className="muted">배송비와 상품 카테고리를 관리합니다. 홈 배너는 “홈페이지 꾸미기”에서 바꿉니다.</p>
        </div>
        <span className={`badge ${settings.source === 'supabase' || settings.source === 'cloudflare' ? 'badge-success' : 'badge-warning'}`}>{settings.source}</span>
      </div>

      {settings.source === 'unavailable' || settings.source === 'demo' ? (
        <div className="admin-note">현재 운영 데이터에 연결되지 않았습니다.</div>
      ) : settings.source === 'cloudflare' ? (
        <div className="admin-note">운영 설정과 카테고리는 Cloudflare D1에서 관리합니다.</div>
      ) : null}

      <ShippingSettingsForm settings={settings} editable={settings.source === 'supabase' || settings.source === 'cloudflare'} />
      <CategorySettingsForm categories={categoryResult.categories} />
    </>
  );
}
