'use client';

import { useEffect, useState, useTransition } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { APP_NAME_KO } from '@closed-commerce/config';
import { Price } from '@closed-commerce/ui';
import type { PayDataKrCheckoutParams } from '@closed-commerce/payment';
import {
  saveShippingAddress,
  setDefaultShippingAddress,
} from '@/app/account/addresses/actions';
import { AddressSearchFields } from '@/components/address-search';
import {
  EMPTY_ADDRESS_FIELDS,
  fieldsFromSavedAddress,
  type AddressFieldsValue,
  type SavedShippingAddress,
} from '@/lib/shipping-addresses';
import { useCartQuote } from './use-cart-quote';

type OrderResult = {
  message?: string;
  orderNumber?: string;
  error?: string;
  requestId?: string;
  status?: 'paid' | 'cancelled' | 'failed' | 'processing' | 'unknown';
  code?: string;
  checkoutUrl?: string;
  checkoutParams?: PayDataKrCheckoutParams;
  installmentOptions?: string[];
};

type CheckoutFormProps = {
  initialAddresses: SavedShippingAddress[];
};

const DEFAULT_PRODUCT_IMAGE = '/brand/dealkey-mark-256.png';
const PAYMENT_PARENT_WINDOW_NAME = 'dealkeyPaymentParent';
const PAYMENT_WINDOW_NAME = 'dealkeyPaymentWindow';
const PAYMENT_WINDOW_FEATURES = 'popup=yes,width=480,height=800,resizable=yes,scrollbars=yes';

function productImageUrl(imageUrl?: string): string {
  if (!imageUrl) return DEFAULT_PRODUCT_IMAGE;
  if (/^https?:\/\//.test(imageUrl) || imageUrl.startsWith('/brand/')) return imageUrl;
  return DEFAULT_PRODUCT_IMAGE;
}

function hasProductImage(imageUrl?: string): boolean {
  return Boolean(imageUrl && (/^https?:\/\//.test(imageUrl) || imageUrl.startsWith('/brand/')));
}

/** 공식 인증결제 필드를 새 결제창 또는 팝업 차단 시 현재 창에 POST한다. */
function submitPayDataKrForm(
  action: string,
  params: PayDataKrCheckoutParams,
  target: string,
) {
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = action;
  form.target = target;
  form.acceptCharset = 'UTF-8';
  for (const [name, value] of Object.entries({
    ...params,
    popuptype: target === '_self' ? 'submit' : 'popup',
  })) {
    if (value === undefined) continue;
    const field = document.createElement('input');
    field.type = 'hidden';
    field.name = name;
    field.value = String(value);
    form.appendChild(field);
  }
  document.body.appendChild(form);
  form.submit();
  window.setTimeout(() => form.remove(), 0);
}

/**
 * KPD의 인증결제 endpoint는 HalbuInfo 한 값을 받기 때문에, 결제창을
 * 열기 전 주문서가 아니라 결제 팝업 안에서 고객이 개월 수를 고르게 한다.
 * 선택을 마치면 같은 팝업에서 KPD 인증결제 화면으로 POST한다.
 * 고를 수 있는 개월은 서버가 결제금액을 보고 내려준 목록만 사용한다.
 */
function renderPaymentSelectionWindow(
  paymentWindow: Window,
  action: string,
  params: PayDataKrCheckoutParams,
  installmentOptions: string[],
) {
  const doc = paymentWindow.document;
  doc.open();
  doc.write(
    '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>결제 방법 선택</title></head><body></body></html>',
  );
  doc.close();

  const style = doc.createElement('style');
  style.textContent = `
    :root { color-scheme: light; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    body { margin: 0; background: #f7f5f0; color: #2b241d; }
    main { max-width: 420px; margin: 0 auto; padding: 32px 24px; }
    h1 { margin: 0 0 10px; font-size: 22px; }
    p { margin: 0 0 24px; color: #6e6256; line-height: 1.55; }
    label { display: block; margin-bottom: 8px; font-weight: 700; }
    select, button { width: 100%; box-sizing: border-box; border-radius: 10px; font: inherit; }
    select { padding: 13px 12px; border: 1px solid #d8cbb9; background: #fff; }
    button { margin-top: 18px; padding: 14px; border: 0; background: #16130f; color: #fff; font-weight: 700; cursor: pointer; }
    button:disabled { opacity: .6; cursor: wait; }
    .amount { margin-bottom: 26px; padding: 14px; border-radius: 10px; background: #fff; font-size: 18px; font-weight: 700; }
    .hint { margin-top: 10px; font-size: 13px; }
  `;
  doc.head.appendChild(style);

  const main = doc.createElement('main');
  const title = doc.createElement('h1');
  title.textContent = '결제 방법 선택';
  main.appendChild(title);
  const description = doc.createElement('p');
  description.textContent = '할부 개월을 선택한 뒤 결제창으로 이동합니다.';
  main.appendChild(description);
  const amount = doc.createElement('div');
  amount.className = 'amount';
  amount.textContent = `결제 금액 ${Number(params.amount).toLocaleString('ko-KR')}원`;
  main.appendChild(amount);

  const label = doc.createElement('label');
  label.textContent = '카드 할부';
  main.appendChild(label);
  const select = doc.createElement('select');
  select.name = 'HalbuInfo';
  select.setAttribute('aria-label', '카드 할부');
  const choices = installmentOptions.length > 0 ? installmentOptions : ['00'];
  const installmentEnabled = choices.length > 1;
  for (const value of choices) {
    const option = doc.createElement('option');
    option.value = value;
    option.textContent = value === '00' ? '일시불' : `${Number(value)}개월`;
    select.appendChild(option);
  }
  main.appendChild(select);
  const hint = doc.createElement('p');
  hint.className = 'hint';
  hint.textContent = installmentEnabled
    ? '5만원 이상 결제에서 카드사별 할부 가능 여부가 적용됩니다.'
    : '5만원 미만 결제는 일시불만 가능합니다.';
  main.appendChild(hint);

  const button = doc.createElement('button');
  button.type = 'button';
  button.textContent = '결제창 열기';
  button.addEventListener('click', () => {
    button.disabled = true;
    button.textContent = '결제창을 여는 중…';
    const form = doc.createElement('form');
    form.method = 'POST';
    form.action = action;
    form.target = '_self';
    form.acceptCharset = 'UTF-8';
    for (const [name, value] of Object.entries({
      ...params,
      // 목록에 없는 값이 남아 있으면 결제사가 할부 오류를 돌려주므로 일시불로 돌린다.
      HalbuInfo: choices.includes(select.value) ? select.value : '00',
      popuptype: 'submit',
    })) {
      if (value === undefined) continue;
      const field = doc.createElement('input');
      field.type = 'hidden';
      field.name = name;
      field.value = String(value);
      form.appendChild(field);
    }
    doc.body.appendChild(form);
    form.submit();
  });
  main.appendChild(button);
  doc.body.appendChild(main);
  paymentWindow.focus();
}

function openPaymentWindow(): Window | null {
  try {
    // PayDataKR가 returnUrl을 부모창으로 보낼 때 사용할 이름을 먼저 맞춘다.
    window.name = PAYMENT_PARENT_WINDOW_NAME;
    return window.open('about:blank', PAYMENT_WINDOW_NAME, PAYMENT_WINDOW_FEATURES);
  } catch {
    return null;
  }
}

function closePaymentWindow(paymentWindow: Window | null) {
  if (paymentWindow && !paymentWindow.closed) paymentWindow.close();
}

function text(form: FormData, key: string): string {
  // FormData.get()의 File을 String()으로 바꾸면 "[object File]"이 된다.
  const value = form.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

async function readResponse(response: Response): Promise<OrderResult> {
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    try {
      return (await response.json()) as OrderResult;
    } catch {
      return {
        error: `주문 응답을 해석하지 못했습니다. (HTTP ${response.status})`,
      };
    }
  }
  const bodyText = await response.text().catch(() => '');
  return {
    error:
      `서버가 예상과 다른 응답을 보냈습니다. (HTTP ${response.status}) ${bodyText.slice(0, 160)}`.trim(),
  };
}

export function CheckoutForm({ initialAddresses }: CheckoutFormProps) {
  const { quote, state } = useCartQuote();
  const [isRememberingAddress, startRememberingAddress] = useTransition();
  const defaultAddress = initialAddresses.find((address) => address.isDefault);
  const [selectedAddressId, setSelectedAddressId] = useState(
    defaultAddress?.id ?? 'new',
  );
  const [recipientName, setRecipientName] = useState(
    defaultAddress?.recipientName ?? '',
  );
  const [phone, setPhone] = useState(defaultAddress?.phone ?? '');
  const [senderName, setSenderName] = useState(APP_NAME_KO);
  const [senderPhone, setSenderPhone] = useState('');
  const [addressFields, setAddressFields] = useState<AddressFieldsValue>(
    defaultAddress
      ? fieldsFromSavedAddress(defaultAddress)
      : { ...EMPTY_ADDRESS_FIELDS },
  );
  const [deliveryMessage, setDeliveryMessage] = useState(
    defaultAddress?.deliveryMessage ?? '',
  );
  const [saveToBook, setSaveToBook] = useState(false);
  const [saveLabel, setSaveLabel] = useState('우리집');
  const [status, setStatus] = useState<'idle' | 'submitting' | 'awaiting' | 'error'>('idle');
  const [activePaymentWindow, setActivePaymentWindow] = useState<Window | null>(null);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (status !== 'awaiting' || !activePaymentWindow) return;
    const timer = window.setInterval(() => {
      if (activePaymentWindow.closed) {
        window.clearInterval(timer);
        setActivePaymentWindow(null);
        setStatus('idle');
        setMessage('결제창이 닫혔습니다. 결제를 진행하셨다면 주문 내역을 먼저 확인해 주세요.');
        return;
      }
      try {
        // 결제사가 결과를 팝업에 반환하는 경우에도 원래 주문서에서 결과를 보여준다.
        const resultUrl = activePaymentWindow.location;
        if (resultUrl.origin === window.location.origin && resultUrl.pathname === '/checkout/result') {
          window.clearInterval(timer);
          window.location.assign(resultUrl.href);
          activePaymentWindow.close();
        }
      } catch {
        // KPD·카드사 화면의 cross-origin 접근은 허용되지 않는다.
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [activePaymentWindow, status]);

  function chooseSavedAddress(address: SavedShippingAddress) {
    setSelectedAddressId(address.id);
    setRecipientName(address.recipientName);
    setPhone(address.phone);
    setAddressFields(fieldsFromSavedAddress(address));
    setDeliveryMessage(address.deliveryMessage);
    setSaveToBook(false);
    setMessage('');
    startRememberingAddress(() => {
      void setDefaultShippingAddress(address.id).then((result) => {
        if (!result.ok) setMessage(result.error);
      });
    });
  }

  function startNewAddress() {
    setSelectedAddressId('new');
    setRecipientName('');
    setPhone('');
    setAddressFields({ ...EMPTY_ADDRESS_FIELDS });
    setDeliveryMessage('');
    setSaveToBook(false);
  }

  function updateAddressFields(value: AddressFieldsValue) {
    setSelectedAddressId('new');
    setAddressFields(value);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === 'submitting' || status === 'awaiting') return;
    const form = new FormData(event.currentTarget);
    // 팝업 허용 여부는 사용자 클릭 직후에만 안정적으로 확인할 수 있다.
    const paymentWindow = openPaymentWindow();
    setStatus('submitting');
    setMessage('');

    try {
      if (selectedAddressId === 'new' && saveToBook) {
        const saved = await saveShippingAddress({
          label: saveLabel,
          recipientName,
          phone,
          ...addressFields,
          deliveryMessage,
          isDefault: true,
        });
        if (!saved.ok) {
          closePaymentWindow(paymentWindow);
          setStatus('error');
          setMessage(saved.error);
          return;
        }
        setSaveToBook(false);
      }

      if (selectedAddressId !== 'new') {
        const remembered = await setDefaultShippingAddress(selectedAddressId);
        if (!remembered.ok) {
          closePaymentWindow(paymentWindow);
          setStatus('error');
          setMessage(remembered.error);
          return;
        }
      }

      // 추천 코드와 구매자 id는 브라우저 값을 믿지 않는다. 서버가 세션과
      // 가입 시 고정된 referral_relationships에서 직접 결정한다.
      const body = {
        promotionCode: text(form, 'promotionCode') || undefined,
        items: (quote?.lines ?? []).map((line) => ({
          productId: line.productId,
          optionId: line.optionId,
          quantity: line.quantity,
        })),
        address: {
          recipientName: recipientName.trim(),
          phone: phone.trim(),
          senderName: senderName.trim() || undefined,
          senderPhone: senderPhone.trim() || undefined,
          postalCode: addressFields.postalCode.trim(),
          addressLine1: addressFields.addressLine1.trim(),
          addressLine2: addressFields.addressLine2.trim() || undefined,
          deliveryMessage: deliveryMessage.trim() || undefined,
        },
      };

      const response = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = await readResponse(response);

      if (!response.ok) {
        closePaymentWindow(paymentWindow);
        setStatus('error');
        setMessage(
          `${result.error ?? '주문을 처리하지 못했습니다.'}${result.requestId ? ` (오류번호 ${result.requestId})` : ''}`,
        );
        return;
      }
      if (!result.checkoutUrl || !result.checkoutParams?.returnUrl || !result.checkoutParams.cnclreturnUrl) {
        closePaymentWindow(paymentWindow);
        setStatus('error');
        setMessage(
          `결제 정보를 준비하지 못했습니다. 페이지를 새로고침하고 다시 시도해 주세요.${result.requestId ? ` (오류번호 ${result.requestId})` : ''}`,
        );
        return;
      }

      const paymentTarget = paymentWindow && !paymentWindow.closed
        ? PAYMENT_WINDOW_NAME
        : '_self';
      if (paymentTarget === PAYMENT_WINDOW_NAME) {
        renderPaymentSelectionWindow(
          paymentWindow!,
          result.checkoutUrl,
          result.checkoutParams,
          // 서버가 목록을 주지 않았다면 일시불만 고를 수 있게 둔다.
          result.installmentOptions ?? ['00'],
        );
        setActivePaymentWindow(paymentWindow);
        setStatus('awaiting');
        setMessage('결제창에서 결제 방법을 선택한 뒤 결제를 진행해 주세요.');
      } else {
        setMessage('브라우저가 팝업을 차단해 현재 창에서 결제창을 엽니다…');
        submitPayDataKrForm(
          result.checkoutUrl,
          result.checkoutParams,
          paymentTarget,
        );
      }
    } catch (caught) {
      closePaymentWindow(paymentWindow);
      setStatus('error');
      setMessage(
        `주문을 보내지 못했습니다: ${caught instanceof Error ? caught.message : String(caught)}`,
      );
    }
  }

  if (state === 'loading')
    return (
      <div className="card empty">
        <p className="muted">주문 정보를 불러오는 중입니다.</p>
      </div>
    );
  if (quote && !quote.authenticated) {
    return (
      <div className="card empty">
        <h3>로그인이 필요합니다.</h3>
        <Link href="/login" className="button button-primary">
          로그인
        </Link>
      </div>
    );
  }
  if (!quote || quote.lines.length === 0) {
    return (
      <div className="card empty">
        <h3>주문할 상품이 없습니다.</h3>
        <Link href="/products" className="button button-primary">
          상품 담으러 가기
        </Link>
      </div>
    );
  }

  return (
    <>
      <form className="two-column" onSubmit={submit} autoComplete="off">
        <div className="card stack">
          <div className="row checkout-shipping-heading">
            <div>
              <p className="eyebrow">SHIPPING</p>
              <h2>배송지 입력</h2>
            </div>
            <Link href="/account/addresses" className="button button-ghost">
              배송지 관리
            </Link>
          </div>

          {initialAddresses.length ? (
            <div className="checkout-address-list" aria-label="저장된 배송지">
              <div className="checkout-address-list-heading">
                <strong>배송지 선택</strong>
                <span className="field-hint">
                  지난번에 선택한 배송지가 기본으로 표시됩니다.
                </span>
              </div>
              {initialAddresses.map((address) => (
                <label
                  className={`checkout-address-option${selectedAddressId === address.id ? ' selected' : ''}`}
                  key={address.id}
                >
                  <input
                    type="radio"
                    name="savedAddress"
                    checked={selectedAddressId === address.id}
                    onChange={() => chooseSavedAddress(address)}
                  />
                  <span>
                    <strong>
                      {address.label}
                      {address.isDefault ? ' · 기본' : ''}
                    </strong>
                    <small>
                      {address.recipientName} · {address.addressLine1}{' '}
                      {address.addressLine2}
                    </small>
                  </span>
                </label>
              ))}
              <button
                className="button button-secondary"
                type="button"
                onClick={startNewAddress}
              >
                새 배송지 입력
              </button>
              {isRememberingAddress ? (
                <p className="field-hint" role="status">
                  선택한 배송지를 기본 배송지로 저장하는 중입니다.
                </p>
              ) : null}
            </div>
          ) : (
            <div className="notice">
              저장된 배송지가 없습니다. 아래에서 새 배송지를 입력하고 주소록
              저장 여부를 먼저 선택해 주세요.
            </div>
          )}

          {selectedAddressId === 'new' ? (
            <div className="full save-address-option">
              <label className="checkbox-field">
                <input
                  type="checkbox"
                  checked={saveToBook}
                  onChange={(event) =>
                    setSaveToBook(event.currentTarget.checked)
                  }
                />
                <span>이 배송지를 배송지 관리에 저장</span>
              </label>
              {saveToBook ? (
                <label className="field">
                  <span className="field-label">배송지명</span>
                  <input
                    className="input"
                    value={saveLabel}
                    onChange={(event) =>
                      setSaveLabel(event.currentTarget.value)
                    }
                    maxLength={40}
                    required
                  />
                </label>
              ) : null}
            </div>
          ) : null}

          <div className="form-grid">
            <label className="field">
              <span className="field-label">받는 분</span>
              <input
                className="input"
                name="recipientName"
                value={recipientName}
                onChange={(event) => {
                  setSelectedAddressId('new');
                  setRecipientName(event.currentTarget.value);
                }}
                maxLength={80}
                required
              />
            </label>
            <label className="field">
              <span className="field-label">연락처 (받는 분)</span>
              <input
                className="input"
                name="phone"
                value={phone}
                onChange={(event) => {
                  setSelectedAddressId('new');
                  setPhone(event.currentTarget.value);
                }}
                inputMode="tel"
                maxLength={30}
                required
              />
            </label>
            <div className="full gift-sender-section">
              <div className="row">
                <span className="field-label">보내는 사람</span>
                <span className="field-hint">
                  기본값 {APP_NAME_KO} · 수정 가능
                </span>
              </div>
              <div className="form-grid gift-sender-grid">
                <label className="field">
                  <span className="field-label">보내는 사람 이름</span>
                  <input
                    className="input"
                    value={senderName}
                    onChange={(event) =>
                      setSenderName(event.currentTarget.value)
                    }
                    maxLength={80}
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">
                    보내는 사람 연락처{' '}
                    <span className="field-hint">(선택)</span>
                  </span>
                  <input
                    className="input"
                    value={senderPhone}
                    onChange={(event) =>
                      setSenderPhone(event.currentTarget.value)
                    }
                    inputMode="tel"
                    maxLength={30}
                  />
                </label>
              </div>
            </div>
            <label className="field">
              <span className="field-label">Promotion Code</span>
              <input
                className="input"
                name="promotionCode"
                placeholder="선택 입력"
              />
            </label>
            <AddressSearchFields
              value={addressFields}
              onChange={updateAddressFields}
            />
            <label className="field full">
              <span className="field-label">배송 요청사항</span>
              <select
                className="select"
                name="deliveryMessage"
                value={deliveryMessage}
                onChange={(event) =>
                  setDeliveryMessage(event.currentTarget.value)
                }
              >
                <option value="">선택 안 함</option>
                <option value="문 앞에 놓아 주세요">문 앞에 놓아 주세요</option>
                <option value="직접 받겠습니다 (부재 시 문 앞)">
                  직접 받겠습니다 (부재 시 문 앞)
                </option>
                <option value="경비실에 맡겨 주세요">
                  경비실에 맡겨 주세요
                </option>
                <option value="택배함에 넣어 주세요">
                  택배함에 넣어 주세요
                </option>
              </select>
            </label>
          </div>
          <div className="notice">
            주문이 접수되면 현재 배송지를 주문에 별도로 보존합니다. 나중에
            주소록을 바꾸거나 지워도 이미 접수된 주문은 바뀌지 않습니다.
          </div>
          <div className="form-actions">
            <button
              className="button button-primary button-large"
              disabled={status === 'submitting' || status === 'awaiting'}
            >
              {status === 'submitting' ? '결제창 준비 중…' : status === 'awaiting' ? '결제 진행 중…' : '결제하기'}
            </button>
          </div>
          {status === 'awaiting' ? (
            <button type="button" className="button button-secondary" onClick={() => activePaymentWindow?.focus()}>
              결제창 다시 보기
            </button>
          ) : null}
          {message && status !== 'error' ? <Link href="/account/orders">주문 내역 확인</Link> : null}
          {message ? (
            <p
              className={`form-message${status === 'error' ? ' form-error' : ''}`}
              role="status"
              style={{ whiteSpace: 'pre-wrap' }}
            >
              {message}
            </p>
          ) : null}
        </div>
        <aside className="card stack">
          <h3>주문 상품</h3>
          {quote.lines.map((line) => (
            <div
              className="checkout-order-line"
              key={`${line.productId}-${line.optionId ?? 'default'}`}
            >
              <Link
                className="checkout-order-line-image"
                href={`/products/${line.slug}`}
                aria-label={`${line.productName} 상품 상세 보기`}
              >
                <Image
                  className={hasProductImage(line.imageUrl) ? '' : 'placeholder'}
                  src={productImageUrl(line.imageUrl)}
                  alt={`${line.productName} 대표 이미지`}
                  fill
                  sizes="58px"
                />
              </Link>
              <span className="checkout-order-line-copy">
                <span>{line.productName} × {line.quantity}</span>
                <small className="muted" style={{ display: 'block' }}>
                  {line.shippingFee === 0
                    ? '무료배송'
                    : `${line.shippingBundleQuantity ?? quote.shippingPolicy.cartonQuantity}개까지 ${line.shippingFee.toLocaleString('ko-KR')}원`}
                </small>
              </span>
              <Price amount={line.unitPrice * line.quantity} />
            </div>
          ))}
          <hr className="divider" />
          <div className="row">
            <span className="muted">상품 합계</span>
            <Price amount={quote.totals.grossAmount} />
          </div>
          <div className="row">
            <span className="muted">배송비</span>
            <Price amount={quote.totals.shippingAmount} />
          </div>
          <p className="muted" style={{ fontSize: '0.82rem', margin: 0 }}>
            배송비는 상품별 묶음 가능 수량과 묶음당 배송비를 기준으로
            계산됩니다.
          </p>
          <div className="row total-line">
            <strong>결제 예정</strong>
            <strong>
              <Price amount={quote.totals.paidAmount} />
            </strong>
          </div>
        </aside>
      </form>
    </>
  );
}
