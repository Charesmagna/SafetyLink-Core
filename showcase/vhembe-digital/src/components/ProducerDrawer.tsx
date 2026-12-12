import React, { useEffect, useState } from 'react';
import { X, MessageCircle, MapPin, Copy, Check, ExternalLink } from 'lucide-react';
import { ProducerListing, PARTY_CONFIG, buildWhatsAppUrl } from '../data/platformData';
import { QrMatrix } from './QrMatrix';

interface ProducerDrawerProps {
  producer: ProducerListing | null;
  onClose: () => void;
}

export const ProducerDrawer: React.FC<ProducerDrawerProps> = ({ producer, onClose }) => {
  const [copiedSlug, setCopiedSlug] = useState(false);

  useEffect(() => {
    if (!producer) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [producer, onClose]);

  if (!producer) return null;

  const storefrontUrl = `${PARTY_CONFIG.portalDomain}/?producer=${producer.slug}`;
  const orderMessage = `Hello United People / Vhembe Digital Desk,\n\nI would like to order or inquire about a Made in Venda product:\n• Product: ${producer.productTitle}\n• Producer: ${producer.businessName} (${producer.town})\n• Listed Price: R${producer.retailPriceZar} (${producer.unitLabel})\n• Listing Link: https://${storefrontUrl}\n\nPlease connect me with the producer.`;
  const waHref = buildWhatsAppUrl(orderMessage, producer.whatsapp);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(`https://${storefrontUrl}`);
      setCopiedSlug(true);
      setTimeout(() => setCopiedSlug(false), 2000);
    } catch {
      setCopiedSlug(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-producer-title"
    >
      <div
        className="w-full max-w-xl bg-white h-full overflow-y-auto border-l border-[#DFE5DF] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top bar */}
        <div className="sticky top-0 z-10 bg-white/95 backdrop-blur-sm px-6 py-4 border-b border-[#DFE5DF] flex items-center justify-between gap-4">
          <div className="text-xs font-medium text-[#525E54] truncate">
            <span>{producer.category}</span>
            <span className="mx-2" aria-hidden="true">·</span>
            <span>{producer.town}, {producer.municipality}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close producer details"
            className="p-2 rounded-lg text-[#525E54] hover:text-[#111612] hover:bg-[#F7F8F6] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Media header */}
        <div className="aspect-[16/10] w-full bg-[#121713] overflow-hidden relative shrink-0">
          {producer.image ? (
            <img
              src={producer.image}
              alt={producer.productTitle}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex flex-col justify-between p-8 bg-gradient-to-br from-[#090C0A] via-[#122617] to-[#0E4A1B] text-white">
              <div className="text-xs font-mono text-[#F2BC1B]">
                Made in Venda · {producer.municipality}
              </div>
              <div>
                <p className="font-display text-2xl font-bold leading-tight">{producer.businessName}</p>
                <p className="text-sm text-white/75 mt-1">{producer.productTitle}</p>
              </div>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="p-6 md:p-8 flex-1 space-y-8">
          <div>
            <p className="text-xs font-medium text-[#127027] mb-2">
              {producer.businessName} · Producer: {producer.ownerName}
            </p>
            <h2
              id="drawer-producer-title"
              className="text-2xl md:text-3xl font-bold text-[#111612] tracking-tight leading-tight headline-balance"
            >
              {producer.productTitle}
            </h2>
            <p className="mt-4 text-[15px] leading-relaxed text-[#525E54]">
              {producer.description}
            </p>
          </div>

          {/* Pricing & location hairline grid */}
          <div className="grid grid-cols-2 gap-4 py-5 border-y border-[#DFE5DF]">
            <div>
              <p className="text-xs text-[#525E54] mb-1">Retail Guide Price</p>
              <p className="font-mono text-2xl font-semibold text-[#111612] tabular-nums">
                R{producer.retailPriceZar.toLocaleString('en-ZA')}
              </p>
              <p className="text-xs text-[#525E54] mt-0.5">{producer.unitLabel}</p>
            </div>
            <div>
              <p className="text-xs text-[#525E54] mb-1">Origin & Supply</p>
              <p className="text-sm font-semibold text-[#111612] flex items-center gap-1.5">
                <MapPin className="w-4 h-4 text-[#127027] shrink-0" />
                {producer.town}, Limpopo
              </p>
              <p className="text-xs text-[#525E54] mt-1">{producer.wholesaleNote}</p>
            </div>
          </div>

          {/* Storefront QR ecosystem preview */}
          <div className="bg-[#F7F8F6] p-6 rounded-xl border border-[#DFE5DF]">
            <div className="flex flex-col sm:flex-row items-start gap-6">
              <QrMatrix
                value={`https://${storefrontUrl}`}
                label={producer.businessName}
                size={128}
                allowDownload
              />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-[#127027] mb-1">
                  Vhembe Digital Storefront QR
                </p>
                <p className="text-sm font-semibold text-[#111612] mb-2">
                  Ready for packaging, market stalls &amp; R524 boards
                </p>
                <p className="text-xs text-[#525E54] leading-relaxed mb-4">
                  Every listed producer receives a clean storefront link under the United People Made in Venda hub so buyers can scan and order directly on WhatsApp.
                </p>
                <div className="flex items-center gap-2">
                  <code className="text-[11px] font-mono text-[#111612] bg-white px-2.5 py-1.5 rounded border border-[#DFE5DF] truncate flex-1">
                    {storefrontUrl}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#111612] bg-white border border-[#DFE5DF] rounded hover:bg-[#F7F8F6] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedSlug ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#127027]" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Sticky footer action */}
        <div className="sticky bottom-0 bg-white px-6 py-4 border-t border-[#DFE5DF] flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="text-xs text-[#525E54]">
            <span className="font-semibold text-[#111612]">Official Desk:</span>{' '}
            <span className="font-mono tabular-nums">{PARTY_CONFIG.whatsappDisplay}</span>
          </div>
          <a
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#127027] rounded-lg hover:bg-[#0E5B1F] transition-colors whitespace-nowrap shrink-0"
          >
            <MessageCircle className="w-4 h-4" />
            Order via WhatsApp
            <ExternalLink className="w-3.5 h-3.5 opacity-80" />
          </a>
        </div>
      </div>
    </div>
  );
};
