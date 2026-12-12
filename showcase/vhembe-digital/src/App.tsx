import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  MapPin,
  Menu,
  MessageCircle,
  QrCode,
  Search,
  X,
} from 'lucide-react';
import {
  ACADEMY_COHORTS,
  CATEGORIES,
  COPY,
  INITIAL_PRODUCERS,
  Language,
  MUNICIPALITIES,
  PARTY_CONFIG,
  ProducerListing,
  ProductCategory,
  SUPPORT_PACKAGES,
  buildWhatsAppUrl,
} from './data/platformData';
import { ProducerDrawer } from './components/ProducerDrawer';
import { QrMatrix } from './components/QrMatrix';

const STORAGE_KEY = 'up_vhembe_digital_producers_v1';

interface RegistrationFormState {
  businessName: string;
  ownerName: string;
  productTitle: string;
  category: Exclude<ProductCategory, 'All'>;
  town: string;
  municipality: ProducerListing['municipality'];
  retailPriceZar: string;
  unitLabel: string;
  whatsapp: string;
  packageInterest: string;
  description: string;
}

const DEFAULT_FORM: RegistrationFormState = {
  businessName: '',
  ownerName: '',
  productTitle: '',
  category: 'Honey',
  town: 'Thohoyandou',
  municipality: 'Thulamela',
  retailPriceZar: '',
  unitLabel: '500g Jar',
  whatsapp: '',
  packageInterest: 'Made in Venda Directory (R0 Free Listing)',
  description: '',
};

export default function App() {
  const [lang, setLang] = useState<Language>('en');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Producers persisted locally so newly submitted producers appear live immediately
  const [producers, setProducers] = useState<ProducerListing[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as ProducerListing[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {
      // Ignore storage read errors
    }
    return INITIAL_PRODUCERS;
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(producers));
    } catch {
      // Ignore storage quota errors
    }
  }, [producers]);

  // Marketplace filters
  const [selectedCategory, setSelectedCategory] = useState<ProductCategory>('All');
  const [selectedMunicipality, setSelectedMunicipality] = useState<string>('All Municipalities');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeProducer, setActiveProducer] = useState<ProducerListing | null>(() => {
    try {
      const slug = new URLSearchParams(window.location.search).get('producer');
      if (slug) {
        return producers.find((p) => p.slug === slug) ?? null;
      }
    } catch {
      // Ignore invalid URL context
    }
    return null;
  });

  // Registration form
  const [form, setForm] = useState<RegistrationFormState>(DEFAULT_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [submittedRecord, setSubmittedRecord] = useState<{
    producer: ProducerListing;
    whatsappMessage: string;
  } | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);

  const t = COPY[lang];

  const filteredProducers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return producers.filter((item) => {
      const matchesCategory = selectedCategory === 'All' || item.category === selectedCategory;
      const matchesMuni =
        selectedMunicipality === 'All Municipalities' ||
        item.municipality === selectedMunicipality;
      const matchesQuery =
        !q ||
        item.productTitle.toLowerCase().includes(q) ||
        item.businessName.toLowerCase().includes(q) ||
        item.town.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q);
      return matchesCategory && matchesMuni && matchesQuery;
    });
  }, [producers, selectedCategory, selectedMunicipality, searchQuery]);

  const scrollToSection = (id: string) => {
    setMobileMenuOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleSelectPackage = (pkgLabel: string) => {
    setForm((prev) => ({ ...prev, packageInterest: pkgLabel }));
    setSubmittedRecord(null);
    scrollToSection('register');
  };

  const handleRegistrationSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!form.businessName.trim() || !form.ownerName.trim() || !form.productTitle.trim()) {
      setFormError('Please enter your business name, producer name, and product title.');
      return;
    }

    const numericPrice = Number(form.retailPriceZar);
    if (!form.retailPriceZar || Number.isNaN(numericPrice) || numericPrice <= 0) {
      setFormError('Please enter a valid retail guide price in ZAR (e.g., 85).');
      return;
    }

    const cleanPhone = form.whatsapp.replace(/[^0-9+]/g, '');
    if (cleanPhone.length < 10) {
      setFormError('Please enter a valid 10-digit South African WhatsApp number (e.g., 071 689 8421).');
      return;
    }

    const slugBase = `${form.businessName}-${form.productTitle}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 42);

    const newProducer: ProducerListing = {
      id: `prod-${Date.now()}`,
      slug: `${slugBase || 'venda-producer'}-${Date.now().toString().slice(-3)}`,
      businessName: form.businessName.trim(),
      ownerName: form.ownerName.trim(),
      productTitle: form.productTitle.trim(),
      category: form.category,
      town: form.town.trim() || 'Thohoyandou',
      municipality: form.municipality,
      retailPriceZar: Math.round(numericPrice),
      unitLabel: form.unitLabel.trim() || 'Per Unit',
      wholesaleNote: `Selected tier: ${form.packageInterest}`,
      description:
        form.description.trim() ||
        `Locally produced ${form.category.toLowerCase()} from ${form.town.trim() || 'Vhembe District'}, registered through the United People × Vhembe Digital Made in Venda portal.`,
      whatsapp: cleanPhone,
      communitySubmitted: true,
      createdAt: new Date().toISOString().slice(0, 10),
    };

    const whatsappMessage = [
      'MADE IN VENDA PRODUCER REGISTRATION (UNITED PEOPLE × VHEMBE DIGITAL)',
      `Producer / Business: ${newProducer.businessName}`,
      `Owner: ${newProducer.ownerName}`,
      `Product: ${newProducer.productTitle} (${newProducer.category})`,
      `Price: R${newProducer.retailPriceZar} · ${newProducer.unitLabel}`,
      `Location: ${newProducer.town}, ${newProducer.municipality} Municipality`,
      `Producer WhatsApp: ${form.whatsapp.trim()}`,
      `Support Tier: ${form.packageInterest}`,
      `Details: ${newProducer.description}`,
    ].join('\n');

    setProducers((prev) => [newProducer, ...prev]);
    setSubmittedRecord({ producer: newProducer, whatsappMessage });
    setSelectedCategory('All');
    setSelectedMunicipality('All Municipalities');
    setSearchQuery('');
    setForm(DEFAULT_FORM);
  };

  const handleCopySummary = async () => {
    if (!submittedRecord) return;
    try {
      await navigator.clipboard.writeText(submittedRecord.whatsappMessage);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      setCopiedSummary(false);
    }
  };

  const announcementWhatsAppHref = buildWhatsAppUrl(
    lang === 've'
      ? 'Aa! Ndi khou ṅwalisa zwibveledzwa zwanga zwa Made in Venda kha United People × Vhembe Digital.'
      : 'Hello United People / Vhembe Digital Desk! I would like to register my Made in Venda products on the Vhembe producer portal.'
  );

  return (
    <div className="min-h-screen bg-[#F7F8F6] text-[#111612] selection:bg-[#127027] selection:text-white">
      {/* STRICT 3-ZONE TOP BAR CONTRACT */}
      <header className="sticky top-0 z-40 bg-[#090C0A]/95 backdrop-blur-md border-b border-white/10">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line brand lockup */}
          <a
            href="#top"
            className="inline-flex items-center gap-3 text-base font-display font-bold tracking-tight text-white whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#F2BC1B]"
          >
            <img
              src={PARTY_CONFIG.logoPath}
              alt="United People South Africa emblem"
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-full object-cover bg-black shrink-0"
            />
            <span>Vhembe Digital</span>
          </a>

          {/* Zone 2: 5 concise single-line text nav links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-white/75"
          >
            <a
              href="#directory"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Directory
            </a>
            <a
              href="#capabilities"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Capabilities
            </a>
            <a
              href="#packages"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Packages
            </a>
            <a
              href="#academy"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Academy
            </a>
            <a
              href="#register"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Register
            </a>
          </nav>

          {/* Zone 3: 1 primary CTA button (+ mobile toggle on small viewports) */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => scrollToSection('register')}
              className="hidden sm:inline-flex items-center px-4 py-2 text-xs font-semibold text-[#090C0A] bg-[#F2BC1B] rounded-lg hover:bg-[#E0AC0E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              List Product
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="md:hidden p-2 text-white/85 hover:text-white rounded-lg cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile menu panel */}
        {mobileMenuOpen && (
          <div className="md:hidden bg-[#090C0A] border-t border-white/10 px-6 py-5 space-y-4">
            <div className="flex flex-col gap-3 text-sm font-medium text-white/85">
              <a href="#directory" onClick={() => setMobileMenuOpen(false)} className="py-1.5">
                Directory
              </a>
              <a href="#capabilities" onClick={() => setMobileMenuOpen(false)} className="py-1.5">
                Capabilities
              </a>
              <a href="#packages" onClick={() => setMobileMenuOpen(false)} className="py-1.5">
                Packages
              </a>
              <a href="#academy" onClick={() => setMobileMenuOpen(false)} className="py-1.5">
                Academy
              </a>
              <a href="#register" onClick={() => setMobileMenuOpen(false)} className="py-1.5">
                Register
              </a>
            </div>
            <button
              type="button"
              onClick={() => scrollToSection('register')}
              className="w-full py-3 px-4 text-sm font-semibold text-[#090C0A] bg-[#F2BC1B] rounded-lg cursor-pointer"
            >
              List Product
            </button>
          </div>
        )}
      </header>

      <main id="top">
        {/* HERO SECTION — DEEP OBSIDIAN CANVAS SEAMLESS WITH UNITED PEOPLE EMBLEM */}
        <section className="bg-[#090C0A] text-white pt-12 pb-16 md:pt-16 md:pb-20 border-b border-white/10">
          <div className="max-w-7xl mx-auto px-6">
            {/* Top contextual bar inside hero: Party attribution + bilingual switch */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-8 border-b border-white/10 mb-10">
              <div className="flex items-center gap-3 text-xs text-white/75 tracking-wide">
                <span className="font-semibold text-[#F2BC1B]">{PARTY_CONFIG.partyName}</span>
                <span aria-hidden="true">·</span>
                <span>{PARTY_CONFIG.iecRef}</span>
                <span aria-hidden="true" className="hidden sm:inline">·</span>
                <span className="hidden sm:inline">{PARTY_CONFIG.headquarters}</span>
              </div>

              {/* Functional Language Switcher (Segmented Control) */}
              <div
                role="group"
                aria-label="Language switch"
                className="inline-flex items-center p-1 bg-[#141A15] border border-white/10 rounded-lg self-start sm:self-auto"
              >
                <button
                  type="button"
                  onClick={() => setLang('en')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    lang === 'en'
                      ? 'bg-[#127027] text-white'
                      : 'text-white/70 hover:text-white'
                  }`}
                >
                  English
                </button>
                <button
                  type="button"
                  onClick={() => setLang('ve')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    lang === 've'
                      ? 'bg-[#127027] text-white'
                      : 'text-white/70 hover:text-white'
                  }`}
                >
                  Tshivenḓa
                </button>
              </div>
            </div>

            {/* Balanced 2-column Hero Split (items-stretch) */}
            <div className="grid lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
              <div className="lg:col-span-6 flex flex-col justify-between gap-8">
                <div>
                  <p className="text-xs font-medium text-[#F2BC1B] tracking-wide mb-4">
                    {t.kicker}
                  </p>
                  <h1 className="text-[clamp(2.25rem,4.1vw,3.75rem)] font-bold tracking-tight leading-[1.08] text-white headline-balance mb-6">
                    {t.heroHeadline}
                  </h1>
                  <p className="text-base md:text-[17px] leading-relaxed text-white/78 max-w-xl">
                    {t.heroSubcopy}
                  </p>
                </div>

                <div className="space-y-8">
                  <div className="flex flex-wrap items-center gap-4">
                    <button
                      type="button"
                      onClick={() => scrollToSection('register')}
                      className="inline-flex items-center gap-2.5 px-6 py-3.5 text-sm font-semibold text-white bg-[#127027] rounded-lg hover:bg-[#0E5B1F] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {t.heroPrimaryCta}
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => scrollToSection('directory')}
                      className="inline-flex items-center gap-2 px-5 py-3.5 text-sm font-semibold text-white/90 border border-white/20 rounded-lg hover:bg-white/5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {t.heroSecondaryCta}
                    </button>
                  </div>

                  {/* Seamless United People Official Emblem Endorsement Strip */}
                  <div className="flex items-center gap-5 pt-6 border-t border-white/10">
                    <div className="w-24 h-20 rounded-lg overflow-hidden bg-black border border-white/10 shrink-0 flex items-center justify-center">
                      <img
                        src={PARTY_CONFIG.logoPath}
                        alt="United People South Africa official logo"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain"
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white">
                        Mu Africa — Together We Rise
                      </p>
                      <p className="text-xs text-white/65 mt-1 leading-relaxed">
                        Digital infrastructure by <span className="text-white/90 font-medium">Vhembe Digital</span> in support of United People’s Venda Industrial Hub &amp; local farmer empowerment mandate.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Right visual: 16:9 Venda harvest photography stretching cleanly */}
              <div className="lg:col-span-6 flex">
                <div className="relative w-full rounded-xl overflow-hidden border border-white/15 bg-[#121713] min-h-[300px]">
                  <img
                    src={PARTY_CONFIG.heroImage}
                    alt="Made in Venda local farm harvest table displaying wild honey, peri-peri chilli sauce, peanut butter, maize meal, and fresh mango juice overlooking Limpopo hills"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent p-6 pt-16">
                    <p className="text-xs font-mono text-[#F2BC1B]">
                      Thohoyandou · Sibasa · Levubu · Makhado · Musina
                    </p>
                    <p className="text-sm font-medium text-white mt-1">
                      Honey · Chilli Sauce · Peanut Butter · Maize Meal · Orchard Juices
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Full-width 4-Column Factual Initiative Row below the Hero Split */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-white/10 mt-12 rounded-xl overflow-hidden border border-white/10">
              <div className="bg-[#111612] p-5">
                <p className="text-xs text-white/60 mb-1">Official WhatsApp Desk</p>
                <p className="font-mono text-lg font-semibold text-[#F2BC1B] tabular-nums">
                  {PARTY_CONFIG.whatsappDisplay}
                </p>
                <p className="text-xs text-white/55 mt-1">Direct producer onboarding</p>
              </div>
              <div className="bg-[#111612] p-5">
                <p className="text-xs text-white/60 mb-1">District Coverage</p>
                <p className="font-mono text-lg font-semibold text-white tabular-nums">
                  4 Municipalities
                </p>
                <p className="text-xs text-white/55 mt-1">All Vhembe towns &amp; villages</p>
              </div>
              <div className="bg-[#111612] p-5">
                <p className="text-xs text-white/60 mb-1">Directory Entry Fee</p>
                <p className="font-mono text-lg font-semibold text-white tabular-nums">
                  R0 Free Listing
                </p>
                <p className="text-xs text-white/55 mt-1">Open to local Venda makers</p>
              </div>
              <div className="bg-[#111612] p-5">
                <p className="text-xs text-white/60 mb-1">Proven Media Engine</p>
                <p className="font-mono text-lg font-semibold text-white tabular-nums">
                  1.2M+ Views
                </p>
                <p className="text-xs text-white/55 mt-1">90-day viral reach (Vhembe Digital)</p>
              </div>
            </div>
          </div>
        </section>

        {/* OFFICIAL ANNOUNCEMENT BAND (BILINGUAL CALL FROM UNITEDPEOPLE.CO.ZA) */}
        <section className="py-12 md:py-16 bg-white border-b border-[#DFE5DF]">
          <div className="max-w-7xl mx-auto px-6">
            <div className="rounded-xl bg-[#F7F8F6] border border-[#DFE5DF] p-6 md:p-10 grid lg:grid-cols-12 gap-8 items-center">
              <div className="lg:col-span-8 space-y-4">
                <p className="text-xs font-semibold text-[#127027]">
                  {t.announcementLabel}
                </p>
                <h2 className="text-2xl md:text-3xl font-bold text-[#111612] tracking-tight headline-balance">
                  {t.announcementTitle}
                </h2>
                {t.announcementBody.map((paragraph, idx) => (
                  <p key={idx} className="text-[15px] leading-relaxed text-[#525E54] max-w-3xl">
                    {paragraph}
                  </p>
                ))}
                <div className="pt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-semibold text-[#111612]">
                  <span>{t.announcementClosing}</span>
                  <span className="text-[#127027]" aria-hidden="true">·</span>
                  <span className="text-[#127027]">{t.announcementMotto}</span>
                </div>
              </div>

              <div className="lg:col-span-4 flex flex-col gap-3 lg:items-end">
                <a
                  href={announcementWhatsAppHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2.5 px-5 py-3.5 text-sm font-semibold text-white bg-[#127027] rounded-lg hover:bg-[#0E5B1F] transition-colors whitespace-nowrap shrink-0 w-full lg:w-auto"
                >
                  <MessageCircle className="w-4 h-4" />
                  {t.announcementCta}
                </a>
                <a
                  href={PARTY_CONFIG.websiteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-[#111612] bg-white border border-[#DFE5DF] rounded-lg hover:bg-[#F7F8F6] transition-colors whitespace-nowrap shrink-0 w-full lg:w-auto"
                >
                  Visit unitedpeople.co.za
                  <ExternalLink className="w-3.5 h-3.5 text-[#525E54]" />
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* MADE IN VENDA PRODUCER & FARMER DIRECTORY */}
        <section id="directory" className="py-16 md:py-24 bg-[#F7F8F6]">
          <div className="max-w-7xl mx-auto px-6">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-10">
              <div className="max-w-2xl">
                <p className="text-xs font-semibold text-[#127027] mb-3">
                  {t.directoryKicker}
                </p>
                <h2 className="text-3xl md:text-4xl font-bold text-[#111612] tracking-tight headline-balance">
                  {t.directoryTitle}
                </h2>
                <p className="mt-3 text-[15px] leading-relaxed text-[#525E54]">
                  {t.directorySubcopy}
                </p>
              </div>
              <div className="text-xs font-mono text-[#525E54] tabular-nums">
                Showing {filteredProducers.length} of {producers.length} verified listings
              </div>
            </div>

            {/* Interactive Filter Controls */}
            <div className="flex flex-col lg:flex-row gap-4 justify-between items-stretch lg:items-center pb-8 mb-8 border-b border-[#DFE5DF]">
              {/* Category segmented filter buttons */}
              <div
                role="tablist"
                aria-label="Filter by product category"
                className="flex flex-wrap items-center gap-1.5"
              >
                {CATEGORIES.map((category) => {
                  const active = selectedCategory === category;
                  return (
                    <button
                      key={category}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSelectedCategory(category)}
                      className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#090C0A] text-white'
                          : 'bg-white text-[#525E54] border border-[#DFE5DF] hover:text-[#111612] hover:border-[#BFC9BF]'
                      }`}
                    >
                      {category}
                    </button>
                  );
                })}
              </div>

              {/* Search + Municipality dropdown */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
                <div className="relative">
                  <Search className="w-4 h-4 text-[#525E54] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search honey, Sibasa, maize..."
                    aria-label="Search local products or towns"
                    className="w-full sm:w-56 pl-10 pr-4 py-2 text-sm bg-white border border-[#DFE5DF] rounded-lg text-[#111612] placeholder:text-[#7A877C] focus:outline-none focus:border-[#127027]"
                  />
                </div>
                <select
                  value={selectedMunicipality}
                  onChange={(e) => setSelectedMunicipality(e.target.value)}
                  aria-label="Filter by Vhembe municipality"
                  className="px-3.5 py-2 text-sm bg-white border border-[#DFE5DF] rounded-lg text-[#111612] focus:outline-none focus:border-[#127027] cursor-pointer"
                >
                  {MUNICIPALITIES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Producer Grid */}
            {filteredProducers.length === 0 ? (
              <div className="bg-white border border-[#DFE5DF] rounded-xl p-12 text-center">
                <p className="text-base font-semibold text-[#111612]">
                  No producers match your current filter.
                </p>
                <p className="text-sm text-[#525E54] mt-1 mb-5">
                  Try clearing your search or list a new Made in Venda product below.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategory('All');
                    setSelectedMunicipality('All Municipalities');
                    setSearchQuery('');
                  }}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#127027] rounded-lg hover:bg-[#0E5B1F] transition-colors cursor-pointer"
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
                {filteredProducers.map((producer) => (
                  <article
                    key={producer.id}
                    className="bg-white border border-[#DFE5DF] rounded-xl overflow-hidden flex flex-col hover:border-[#127027]/50 transition-colors"
                  >
                    {/* Image or clean typographic studio plate for secondary items */}
                    <button
                      type="button"
                      onClick={() => setActiveProducer(producer)}
                      className="aspect-[4/3] w-full bg-[#111612] overflow-hidden text-left block cursor-pointer group focus-visible:outline-2 focus-visible:outline-[#127027]"
                    >
                      {producer.image ? (
                        <img
                          src={producer.image}
                          alt={producer.productTitle}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                        />
                      ) : (
                        <div className="w-full h-full p-6 flex flex-col justify-between bg-gradient-to-br from-[#090C0A] via-[#122617] to-[#127027] text-white">
                          <div className="flex items-center justify-between text-xs font-mono text-[#F2BC1B]">
                            <span>{producer.category}</span>
                            <span>{producer.town}</span>
                          </div>
                          <div>
                            <p className="font-display text-xl font-bold leading-snug">
                              {producer.businessName}
                            </p>
                            <p className="text-xs text-white/75 mt-1">
                              Made in Venda · {producer.municipality}
                            </p>
                          </div>
                        </div>
                      )}
                    </button>

                    <div className="p-6 flex-1 flex flex-col">
                      {/* Quiet unboxed 1-line metadata kicker (zero pill badges) */}
                      <div className="flex items-center gap-2 text-xs text-[#525E54] mb-2">
                        <span className="font-medium text-[#127027]">{producer.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>{producer.town}</span>
                        {producer.communitySubmitted && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-[#111612]">New Submission</span>
                          </>
                        )}
                      </div>

                      <h3 className="text-lg font-bold text-[#111612] leading-snug mb-1">
                        {producer.productTitle}
                      </h3>
                      <p className="text-xs text-[#525E54] mb-3">{producer.businessName}</p>
                      <p className="text-sm text-[#525E54] leading-relaxed line-clamp-2 mb-6 flex-1">
                        {producer.description}
                      </p>

                      {/* Bottom price & action row */}
                      <div className="pt-4 border-t border-[#DFE5DF] flex items-center justify-between gap-3">
                        <div>
                          <p className="font-mono text-lg font-semibold text-[#111612] tabular-nums">
                            R{producer.retailPriceZar.toLocaleString('en-ZA')}
                          </p>
                          <p className="text-[11px] text-[#525E54]">{producer.unitLabel}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveProducer(producer)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#111612] bg-[#F7F8F6] border border-[#DFE5DF] rounded-lg hover:bg-[#090C0A] hover:text-white hover:border-[#090C0A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          Order &amp; QR
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* VHEMBE DIGITAL CAPABILITIES & PROOF (ASYMMETRIC BENTO GRID) */}
        <section id="capabilities" className="py-16 md:py-24 bg-white border-y border-[#DFE5DF]">
          <div className="max-w-7xl mx-auto px-6">
            <div className="max-w-2xl mb-12">
              <p className="text-xs font-semibold text-[#127027] mb-3">
                {t.capabilitiesKicker}
              </p>
              <h2 className="text-3xl md:text-4xl font-bold text-[#111612] tracking-tight headline-balance">
                {t.capabilitiesTitle}
              </h2>
              <p className="mt-3 text-[15px] leading-relaxed text-[#525E54]">
                {t.capabilitiesSubcopy}
              </p>
            </div>

            {/* Asymmetric 3-column bento layout (col-span-2 + col-span-1) */}
            <div className="grid lg:grid-cols-3 gap-6">
              {/* 01. Storefronts & WhatsApp Commerce (Wide Card) */}
              <div className="lg:col-span-2 bg-[#F7F8F6] border border-[#DFE5DF] rounded-xl p-8 flex flex-col justify-between gap-8">
                <div>
                  <p className="text-xs font-mono text-[#127027] font-semibold mb-3">
                    01. Producer Storefronts &amp; WhatsApp Ordering
                  </p>
                  <h3 className="text-2xl font-bold text-[#111612] tracking-tight mb-3 headline-balance">
                    Every Village Producer Gets a Dedicated Web Page &amp; Direct Buyer Line
                  </h3>
                  <p className="text-[15px] text-[#525E54] leading-relaxed max-w-2xl">
                    Instead of losing orders in unorganized social media comments, each local farm or cooperative gets a clean subpage under the United People hub with retail/wholesale pricing, product photography, Google Reviews, and one-tap WhatsApp order dispatch.
                  </p>
                </div>
                <div className="grid sm:grid-cols-3 gap-4 pt-6 border-t border-[#DFE5DF]">
                  <div>
                    <p className="font-mono text-sm font-semibold text-[#111612]">/dzimauli-honey</p>
                    <p className="text-xs text-[#525E54] mt-0.5">Dedicated producer URL</p>
                  </div>
                  <div>
                    <p className="font-mono text-sm font-semibold text-[#111612]">1-Tap WhatsApp</p>
                    <p className="text-xs text-[#525E54] mt-0.5">Pre-filled order messages</p>
                  </div>
                  <div>
                    <p className="font-mono text-sm font-semibold text-[#111612]">Local SEO</p>
                    <p className="text-xs text-[#525E54] mt-0.5">Google Maps &amp; Reviews push</p>
                  </div>
                </div>
              </div>

              {/* 02. QR Code Ecosystem (Tall Accent Card with Live QR) */}
              <div className="bg-[#090C0A] text-white border border-[#090C0A] rounded-xl p-8 flex flex-col justify-between gap-6">
                <div>
                  <p className="text-xs font-mono text-[#F2BC1B] font-semibold mb-3">
                    02. Physical QR Network
                  </p>
                  <h3 className="text-xl font-bold tracking-tight mb-3">
                    From R524 Billboards to Market Stalls
                  </h3>
                  <p className="text-sm text-white/75 leading-relaxed">
                    Every jar, bottle, taxi-rank poster, and Elephant Circle billboard carries a trackable QR code linking shoppers straight into the Made in Venda directory.
                  </p>
                </div>
                <div className="pt-4 border-t border-white/10 flex items-center gap-4">
                  <QrMatrix
                    value={PARTY_CONFIG.portalUrl}
                    label="Made in Venda Hub"
                    size={84}
                  />
                  <div className="text-xs text-white/70 space-y-1">
                    <p className="font-semibold text-white">Scan-to-Order Loop</p>
                    <p>Links shoppers straight to {PARTY_CONFIG.portalDomain} with tracked scans per town.</p>
                  </div>
                </div>
              </div>

              {/* 03. Viral Media Engine & Founder Proof (Adjacent Claim-to-Proof) */}
              <div className="bg-[#F7F8F6] border border-[#DFE5DF] rounded-xl p-8 flex flex-col justify-between gap-6">
                <div>
                  <p className="text-xs font-mono text-[#127027] font-semibold mb-3">
                    03. Proven Viral Content Engine
                  </p>
                  <h3 className="text-xl font-bold text-[#111612] tracking-tight mb-3">
                    Regional Attention That Converts Into Foot Traffic
                  </h3>
                  <p className="text-sm text-[#525E54] leading-relaxed">
                    Operated by <span className="font-semibold text-[#111612]">{PARTY_CONFIG.founderName}</span> (former Kovsie TV Production Manager, UFS BA Communication Science Top Achiever), Vhembe Digital pairs short-form AI &amp; documentary Reels with local producer spotlights.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-4 pt-5 border-t border-[#DFE5DF]">
                  <div>
                    <p className="font-mono text-2xl font-bold text-[#127027] tabular-nums">1.2M</p>
                    <p className="text-xs text-[#525E54] mt-0.5">Verified views in 90 days (Zanele Ruby engine)</p>
                  </div>
                  <div>
                    <p className="font-mono text-2xl font-bold text-[#111612] tabular-nums">86,231</p>
                    <p className="text-xs text-[#525E54] mt-0.5">Organic engagements (+123% period growth)</p>
                  </div>
                </div>
              </div>

              {/* 04. Vhembe Digital Youth Academy (Wide Card) */}
              <div
                id="academy"
                className="lg:col-span-2 bg-white border border-[#DFE5DF] rounded-xl p-8 flex flex-col justify-between gap-8"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="max-w-xl">
                    <p className="text-xs font-mono text-[#127027] font-semibold mb-3">
                      04. Vhembe Digital Academy · Youth Skills Wing
                    </p>
                    <h3 className="text-2xl font-bold text-[#111612] tracking-tight mb-2 headline-balance">
                      Training Unemployed Vhembe Youth (18–35) to Build &amp; Run Local Storefronts
                    </h3>
                    <p className="text-sm text-[#525E54] leading-relaxed">
                      Hybrid weekend + WhatsApp/Zoom cohorts where graduates earn a Vhembe Digital Academy certificate and onboard real Vhembe farmers onto this platform.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      handleSelectPackage('Vhembe Digital Academy Cohort Application (Youth 18-35)')
                    }
                    className="px-4 py-2.5 text-xs font-semibold text-white bg-[#090C0A] rounded-lg hover:bg-[#127027] transition-colors whitespace-nowrap shrink-0 self-start cursor-pointer"
                  >
                    Apply for Cohort
                  </button>
                </div>

                <div className="grid md:grid-cols-3 gap-5 pt-6 border-t border-[#DFE5DF]">
                  {ACADEMY_COHORTS.map((cohort) => (
                    <div key={cohort.index} className="space-y-1.5">
                      <div className="text-xs font-mono text-[#127027] font-semibold">
                        {cohort.index} {cohort.duration}
                      </div>
                      <h4 className="text-sm font-bold text-[#111612]">{cohort.title}</h4>
                      <p className="text-xs text-[#525E54] leading-relaxed">{cohort.summary}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SUPPORT & DIGITAL PACKAGES (DARK OBSIDIAN BAND) */}
        <section id="packages" className="py-16 md:py-24 bg-[#090C0A] text-white">
          <div className="max-w-7xl mx-auto px-6">
            <div className="max-w-2xl mb-12">
              <p className="text-xs font-semibold text-[#F2BC1B] mb-3">
                {t.packagesKicker}
              </p>
              <h2 className="text-3xl md:text-4xl font-bold tracking-tight headline-balance">
                {t.packagesTitle}
              </h2>
              <p className="mt-3 text-[15px] leading-relaxed text-white/75">
                {t.packagesSubcopy}
              </p>
            </div>

            <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-5">
              {SUPPORT_PACKAGES.map((pkg) => (
                <div
                  key={pkg.id}
                  className={`rounded-xl p-6 flex flex-col justify-between border ${
                    pkg.highlight
                      ? 'bg-[#122617] border-[#127027]'
                      : 'bg-[#121713] border-white/10'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-4">
                      <h3 className="text-lg font-bold text-white">{pkg.name}</h3>
                      {pkg.highlight && (
                        <span className="text-[11px] font-mono font-semibold text-[#F2BC1B]">
                          Recommended
                        </span>
                      )}
                    </div>

                    <div className="pb-5 mb-5 border-b border-white/10">
                      <p className="font-mono text-3xl font-bold text-white tabular-nums">
                        {pkg.setupPrice}
                      </p>
                      <p className="text-xs font-mono text-[#F2BC1B] mt-1">{pkg.monthlyPrice}</p>
                      <p className="text-xs text-white/65 mt-3 leading-relaxed">{pkg.audience}</p>
                    </div>

                    <ul className="space-y-3 mb-8">
                      {pkg.features.map((feat, i) => (
                        <li key={i} className="flex items-start gap-2.5 text-sm text-white/85">
                          <Check className="w-4 h-4 text-[#F2BC1B] shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      handleSelectPackage(`${pkg.name} (${pkg.setupPrice} ${pkg.monthlyPrice})`)
                    }
                    className={`w-full py-3 px-4 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      pkg.highlight
                        ? 'bg-[#F2BC1B] text-[#090C0A] hover:bg-[#E0AC0E]'
                        : 'bg-white/10 text-white hover:bg-[#127027]'
                    }`}
                  >
                    Select {pkg.name}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* OFFICIAL PRODUCER REGISTRATION & WHATSAPP DESK */}
        <section id="register" className="py-16 md:py-24 bg-[#F7F8F6]">
          <div className="max-w-7xl mx-auto px-6">
            <div className="grid lg:grid-cols-12 gap-10 items-start">
              {/* Left info column */}
              <div className="lg:col-span-5 space-y-6">
                <div>
                  <p className="text-xs font-semibold text-[#127027] mb-3">
                    {t.registerKicker}
                  </p>
                  <h2 className="text-3xl md:text-4xl font-bold text-[#111612] tracking-tight headline-balance">
                    {t.registerTitle}
                  </h2>
                  <p className="mt-3 text-[15px] leading-relaxed text-[#525E54]">
                    {t.registerSubcopy}
                  </p>
                </div>

                <div className="bg-white border border-[#DFE5DF] rounded-xl p-6 space-y-4">
                  <p className="text-xs font-semibold text-[#111612]">
                    How Onboarding Works
                  </p>
                  <ol className="space-y-3 text-sm text-[#525E54]">
                    <li>
                      <span className="font-mono font-semibold text-[#127027] mr-2">01.</span>
                      Complete your product, town, and pricing details in the form.
                    </li>
                    <li>
                      <span className="font-mono font-semibold text-[#127027] mr-2">02.</span>
                      Your listing publishes immediately in the Made in Venda directory above with a printable QR sticker.
                    </li>
                    <li>
                      <span className="font-mono font-semibold text-[#127027] mr-2">03.</span>
                      Tap the generated WhatsApp link to send your registration directly to{' '}
                      <span className="font-mono font-semibold text-[#111612] tabular-nums">
                        {PARTY_CONFIG.whatsappDisplay}
                      </span>.
                    </li>
                  </ol>
                </div>

                <div className="bg-[#090C0A] text-white rounded-xl p-6 flex items-center gap-4">
                  <img
                    src={PARTY_CONFIG.logoPath}
                    alt="United People South Africa logo"
                    referrerPolicy="no-referrer"
                    className="w-16 h-16 rounded-lg object-contain bg-black shrink-0"
                  />
                  <div>
                    <p className="text-xs font-mono text-[#F2BC1B]">United People × Vhembe Digital</p>
                    <p className="text-sm font-semibold mt-0.5">
                      Kha ri tikedze zwibveledzwa zwa hayani
                    </p>
                    <p className="text-xs text-white/65 mt-1 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-[#F2BC1B]" />
                      {PARTY_CONFIG.headquarters}
                    </p>
                  </div>
                </div>
              </div>

              {/* Right form / confirmation column */}
              <div className="lg:col-span-7 bg-white border border-[#DFE5DF] rounded-xl p-6 md:p-8">
                {submittedRecord ? (
                  <div className="space-y-6">
                    <div className="pb-6 border-b border-[#DFE5DF]">
                      <p className="text-xs font-semibold text-[#127027] mb-2">
                        Listing Published Locally · Ready for WhatsApp Verification
                      </p>
                      <h3 className="text-2xl font-bold text-[#111612]">
                        {submittedRecord.producer.productTitle} is now in the directory
                      </h3>
                      <p className="text-sm text-[#525E54] mt-2">
                        Send the pre-formatted summary below to the official United People WhatsApp desk ({PARTY_CONFIG.whatsappDisplay}) to complete verification.
                      </p>
                    </div>

                    <pre className="p-4 rounded-lg bg-[#F7F8F6] border border-[#DFE5DF] text-xs font-mono text-[#111612] whitespace-pre-wrap leading-relaxed overflow-x-auto">
                      {submittedRecord.whatsappMessage}
                    </pre>

                    <div className="flex flex-wrap items-center gap-3">
                      <a
                        href={buildWhatsAppUrl(submittedRecord.whatsappMessage)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#127027] rounded-lg hover:bg-[#0E5B1F] transition-colors whitespace-nowrap shrink-0"
                      >
                        <MessageCircle className="w-4 h-4" />
                        Send to WhatsApp ({PARTY_CONFIG.whatsappDisplay})
                      </a>

                      <button
                        type="button"
                        onClick={handleCopySummary}
                        className="inline-flex items-center gap-2 px-4 py-3 text-sm font-semibold text-[#111612] bg-white border border-[#DFE5DF] rounded-lg hover:bg-[#F7F8F6] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {copiedSummary ? (
                          <>
                            <Check className="w-4 h-4 text-[#127027]" />
                            Copied Summary
                          </>
                        ) : (
                          <>
                            <Copy className="w-4 h-4" />
                            Copy Summary
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setActiveProducer(submittedRecord.producer);
                        }}
                        className="inline-flex items-center gap-2 px-4 py-3 text-sm font-semibold text-[#127027] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        View QR Sticker
                      </button>
                    </div>

                    <div className="pt-4 border-t border-[#DFE5DF]">
                      <button
                        type="button"
                        onClick={() => setSubmittedRecord(null)}
                        className="text-xs font-semibold text-[#525E54] hover:text-[#111612] cursor-pointer"
                      >
                        Register another Made in Venda product
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleRegistrationSubmit} className="space-y-5" noValidate>
                    {formError && (
                      <div
                        role="alert"
                        className="p-3.5 rounded-lg bg-[#FDF2F2] border border-[#F5C2C2] text-sm text-[#9B1C1C]"
                      >
                        {formError}
                      </div>
                    )}

                    <div className="grid sm:grid-cols-2 gap-4">
                      <div>
                        <label
                          htmlFor="businessName"
                          className="block text-xs font-semibold text-[#111612] mb-1.5"
                        >
                          Business / Farm / Co-op Name *
                        </label>
                        <input
                          id="businessName"
                          type="text"
                          required
                          value={form.businessName}
                          onChange={(e) => setForm({ ...form, businessName: e.target.value })}
                          placeholder="e.g. Dzimauli Mountain Apiaries"
                          className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFE5DF] rounded-lg text-[#111612] focus:outline-none focus:border-[#127027]"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="ownerName"
                          className="block text-xs font-semibold text-[#111612] mb-1.5"
                        >
                          Producer Full Name *
                        </label>
                        <input
                          id="ownerName"
                          type="text"
                          required
                          value={form.ownerName}
                          onChange={(e) => setForm({ ...form, ownerName: e.target.value })}
                          placeholder="e.g. Rendani Mulaudzi"
                          className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFE5DF] rounded-lg text-[#111612] focus:outline-none focus:border-[#127027]"
                        />
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-4">
                      <div>
                        <label
                          htmlFor="productTitle"
                          className="block text-xs font-semibold text-[#111612] mb-1.5"
                        >
                          Product Name *
                        </label>
                        <input
                          id="productTitle"
                          type="text"
                          required
                          value={form.productTitle}
                          onChange={(e) => setForm({ ...form, productTitle: e.target.value })}
                          placeholder="e.g. Raw Venda Wild Honey"
                          className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFE5DF] rounded-lg text-[#111612] focus:outline-none focus:border-[#127027]"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="category"
                          className="block text-xs font-semibold text-[#111612] mb-1.5"
                        >
                          Product Category
                        </label>
                        <select
                          id="category"
                          value={form.category}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              category: e.target.value as Exclude<ProductCategory, 'All'>,
                            })
                          }
                          className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFE5DF] rounded-lg text-[#111612] focus:outline-none focus:border-[#127027]"
                        >
                          {CATEGORIES.filter((c) => c !== 'All').map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-3 gap-4">
                      <div>
                        <label
                          htmlFor="retailPriceZar"
                          className="block text-xs font-semibold text-[#111612] mb-1.5"
                        >
                          Price (ZAR) *
                        </label>
                        <input
                          id="retailPriceZar"
                          type="number"
                          min="1"
                          required
                          value={form.retailPriceZar}
                          onChange={(e) => setForm({ ...form, retailPriceZar: e.target.value })}
                          placeholder="85"
                          className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-white border border-[#DFE5DF] rounded-lg text-[#111612] focus:outline-none focus:border-[#127027]"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="unitLabel"
                          className="block text-xs font-semibold text-[#111612] mb-1.5"
                        >
                          Pack Size / Unit
                        </label>
                        <input
                          id="unitLabel"
                          type="text"
                          value={form.unitLabel}
                          onChange={(e) => setForm({ ...form, unitLabel: e.target.value })}
                          placeholder="500g Jar / 5kg Bag"
                          className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFE5DF] rounded-lg text-[#111612] focus:outline-none focus:border-[#127027]"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="whatsapp"
                          className="block text-xs font-semibold text-[#111612] mb-1.5"
                        >
                          Your WhatsApp *
                        </label>
                        <input
                          id="whatsapp"
                          type="tel"
                          required
                          value={form.whatsapp}
                          onChange={(e) => setForm({ ...form, whatsapp: e.target.value })}
                          placeholder="071 689 8421"
                          className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-white border border-[#DFE5DF] rounded-lg text-[#111612] focus:outline-none focus:border-[#127027]"
                        />
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-4">
                      <div>
                        <label
                          htmlFor="town"
                          className="block text-xs font-semibold text-[#111612] mb-1.5"
                        >
                          Town or Village
                        </label>
                        <input
                          id="town"
                          type="text"
                          value={form.town}
                          onChange={(e) => setForm({ ...form, town: e.target.value })}
                          placeholder="e.g. Thohoyandou, Sibasa, Levubu"
                          className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFE5DF] rounded-lg text-[#111612] focus:outline-none focus:border-[#127027]"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="municipality"
                          className="block text-xs font-semibold text-[#111612] mb-1.5"
                        >
                          Vhembe Municipality
                        </label>
                        <select
                          id="municipality"
                          value={form.municipality}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              municipality: e.target.value as ProducerListing['municipality'],
                            })
                          }
                          className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFE5DF] rounded-lg text-[#111612] focus:outline-none focus:border-[#127027]"
                        >
                          <option value="Thulamela">Thulamela</option>
                          <option value="Makhado">Makhado</option>
                          <option value="Musina">Musina</option>
                          <option value="Collins Chabane">Collins Chabane</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="packageInterest"
                        className="block text-xs font-semibold text-[#111612] mb-1.5"
                      >
                        Selected Support Tier
                      </label>
                      <select
                        id="packageInterest"
                        value={form.packageInterest}
                        onChange={(e) => setForm({ ...form, packageInterest: e.target.value })}
                        className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFE5DF] rounded-lg text-[#111612] focus:outline-none focus:border-[#127027]"
                      >
                        <option value="Made in Venda Directory (R0 Free Listing)">
                          Made in Venda Directory (R0 Free Listing)
                        </option>
                        <option value="Youth & Student Maker (R1,500 + R300 / mo)">
                          Youth &amp; Student Maker (R1,500 + R300 / mo)
                        </option>
                        <option value="Growth Producer (R4,500 + R450 / mo)">
                          Growth Producer (R4,500 + R450 / mo)
                        </option>
                        <option value="Industrial & Co-op VIP (R7,500 + R750 / mo)">
                          Industrial &amp; Co-op VIP (R7,500 + R750 / mo)
                        </option>
                        <option value="Vhembe Digital Academy Cohort Application (Youth 18-35)">
                          Vhembe Digital Academy Cohort Application (Youth 18–35)
                        </option>
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="description"
                        className="block text-xs font-semibold text-[#111612] mb-1.5"
                      >
                        Product Description &amp; Wholesale Availability
                      </label>
                      <textarea
                        id="description"
                        rows={3}
                        value={form.description}
                        onChange={(e) => setForm({ ...form, description: e.target.value })}
                        placeholder="Describe how your product is made, quantities available, and delivery options in Vhembe."
                        className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFE5DF] rounded-lg text-[#111612] focus:outline-none focus:border-[#127027] resize-y"
                      />
                    </div>

                    <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <p className="text-xs text-[#525E54]">
                        Publishes to your local directory preview and prepares your WhatsApp submission.
                      </p>
                      <button
                        type="submit"
                        className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-[#127027] rounded-lg hover:bg-[#0E5B1F] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Submit &amp; Generate WhatsApp
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* QUIET, AUTHORITATIVE FOOTER */}
      <footer className="bg-[#090C0A] text-white border-t border-white/10 py-14">
        <div className="max-w-7xl mx-auto px-6">
          <div className="grid md:grid-cols-12 gap-10 pb-10 border-b border-white/10">
            <div className="md:col-span-5 space-y-4">
              <div className="flex items-center gap-3.5">
                <img
                  src={PARTY_CONFIG.logoPath}
                  alt="United People South Africa emblem"
                  referrerPolicy="no-referrer"
                  className="w-11 h-11 rounded-full object-cover bg-black"
                />
                <div>
                  <p className="font-display text-lg font-bold text-white leading-tight">
                    Vhembe Digital
                  </p>
                  <p className="text-xs text-[#F2BC1B]">
                    Under {PARTY_CONFIG.partyName} · {PARTY_CONFIG.iecRef}
                  </p>
                </div>
              </div>
              <p className="text-sm text-white/65 leading-relaxed max-w-sm">
                Connecting Vhembe District farmers, food makers, and youth creators with modern storefronts, QR campaigns, and direct WhatsApp commerce.
              </p>
            </div>

            <div className="md:col-span-3 space-y-3">
              <p className="text-xs font-semibold text-white/90">Portal Sections</p>
              <ul className="space-y-2 text-sm text-white/65">
                <li>
                  <a href="#directory" className="hover:text-white transition-colors">
                    Made in Venda Directory
                  </a>
                </li>
                <li>
                  <a href="#capabilities" className="hover:text-white transition-colors">
                    Vhembe Digital Engine
                  </a>
                </li>
                <li>
                  <a href="#packages" className="hover:text-white transition-colors">
                    Support Packages
                  </a>
                </li>
                <li>
                  <a href="#academy" className="hover:text-white transition-colors">
                    Youth Digital Academy
                  </a>
                </li>
              </ul>
            </div>

            <div className="md:col-span-4 space-y-3">
              <p className="text-xs font-semibold text-white/90">Official Contacts</p>
              <ul className="space-y-2 text-sm text-white/65">
                <li>{PARTY_CONFIG.headquarters}</li>
                <li>
                  Official WhatsApp Desk:{' '}
                  <a
                    href={announcementWhatsAppHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono text-[#F2BC1B] hover:underline tabular-nums"
                  >
                    {PARTY_CONFIG.whatsappDisplay}
                  </a>
                </li>
                <li>
                  Party Portal:{' '}
                  <a
                    href={PARTY_CONFIG.websiteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-white hover:underline"
                  >
                    unitedpeople.co.za
                  </a>
                </li>
                <li className="text-xs text-white/50 pt-1">
                  Digital Operations: {PARTY_CONFIG.founderName}
                </li>
              </ul>
            </div>
          </div>

          <div className="pt-6 flex flex-col sm:flex-row justify-between items-center gap-3 text-xs text-white/50">
            <p>© 2026 United People South Africa × Vhembe Digital. Made in Venda.</p>
            <p className="text-white/70 font-medium">Mu Africa — Together We Rise</p>
          </div>
        </div>
      </footer>

      {/* Producer Detail & QR Drawer */}
      <ProducerDrawer
        producer={activeProducer}
        onClose={() => setActiveProducer(null)}
      />
    </div>
  );
}
