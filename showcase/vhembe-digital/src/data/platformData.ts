import heroVendaImg from '../assets/images/hero_venda_producers_1797097307852.jpg';
import honeyImg from '../assets/images/product_venda_honey_1797097307817.jpg';
import chilliImg from '../assets/images/product_chilli_sauce_1797097308362.jpg';
import peanutImg from '../assets/images/product_peanut_butter_1797097307729.jpg';
import maizeJuiceImg from '../assets/images/product_maize_juice_1797097308356.jpg';

export type Language = 'en' | 've';

export type ProductCategory =
  | 'All'
  | 'Honey'
  | 'Sauces & Condiments'
  | 'Nut Butters'
  | 'Beverages & Maize'
  | 'Fresh Produce'
  | 'Crafts & Textiles';

export interface ProducerListing {
  id: string;
  slug: string;
  businessName: string;
  ownerName: string;
  productTitle: string;
  category: Exclude<ProductCategory, 'All'>;
  town: string;
  municipality: 'Thulamela' | 'Makhado' | 'Musina' | 'Collins Chabane';
  retailPriceZar: number;
  unitLabel: string;
  wholesaleNote: string;
  description: string;
  whatsapp: string;
  image?: string;
  featured?: boolean;
  communitySubmitted?: boolean;
  createdAt: string;
}

export const PARTY_CONFIG = {
  partyName: 'United People South Africa',
  platformName: 'Vhembe Digital',
  iecRef: 'IEC Ref: 2117',
  headquarters: 'Thohoyandou, Vhembe District, Limpopo',
  founderName: 'Tshilidzi Mukwevho',
  websiteUrl: 'https://unitedpeople.co.za',
  portalDomain: 'vhembedigital.safetylink.online',
  portalUrl: 'https://vhembedigital.safetylink.online',
  whatsappDisplay: '071 689 8421',
  whatsappIntl: '27716898421',
  logoPath: '/assets/aistudio/FB_IMG_1797096937460_193b0a44.jpg',
  heroImage: heroVendaImg,
} as const;

export const CATEGORIES: ProductCategory[] = [
  'All',
  'Honey',
  'Sauces & Condiments',
  'Nut Butters',
  'Beverages & Maize',
  'Fresh Produce',
  'Crafts & Textiles',
];

export const MUNICIPALITIES: string[] = [
  'All Municipalities',
  'Thulamela',
  'Makhado',
  'Musina',
  'Collins Chabane',
];

export const INITIAL_PRODUCERS: ProducerListing[] = [
  {
    id: 'prod-thathe-honey',
    slug: 'thathe-vondo-raw-mountain-honey',
    businessName: 'Thathe Vondo Apiary',
    ownerName: 'Mukondeleli Netshitenzhe',
    productTitle: 'Raw Soutpansberg Wildflower Honey',
    category: 'Honey',
    town: 'Sibasa',
    municipality: 'Thulamela',
    retailPriceZar: 95,
    unitLabel: '500g Glass Jar',
    wholesaleNote: 'Bulk 12-jar & 5L buckets available for retail',
    description:
      'Unfiltered, cold-extracted wildflower and eucalyptus honey harvested along the misty slopes near Thathe Vondo forest. Zero added sugar, pure Limpopo nectar.',
    whatsapp: '0716898421',
    image: honeyImg,
    featured: true,
    createdAt: '2026-06-01',
  },
  {
    id: 'prod-levubu-chilli',
    slug: 'levubu-valley-peri-chilli-sauce',
    businessName: 'Levubu Valley Kitchen',
    ownerName: 'Rendani Mulaudzi',
    productTitle: 'Roasted Venda Peri-Peri & Garlic Sauce',
    category: 'Sauces & Condiments',
    town: 'Levubu',
    municipality: 'Makhado',
    retailPriceZar: 65,
    unitLabel: '250ml Bottle',
    wholesaleNote: 'Cases of 24 bottles for spaza shops & lodges',
    description:
      'Small-batch fire-roasted bird-eye chillies blended with Levubu citrus, garlic, and natural herbs. Bottled fresh with tamper-evident seals and QR traceability.',
    whatsapp: '0716898421',
    image: chilliImg,
    featured: true,
    createdAt: '2026-06-02',
  },
  {
    id: 'prod-dzanani-peanut',
    slug: 'dzanani-stone-ground-peanut-butter',
    businessName: 'Dzanani Harvest Co-op',
    ownerName: 'Phathutshedzo Ramabulana',
    productTitle: 'Stone-Ground Roasted Venda Peanut Butter',
    category: 'Nut Butters',
    town: 'Nzhelele',
    municipality: 'Makhado',
    retailPriceZar: 75,
    unitLabel: '400g Tub',
    wholesaleNote: '1kg catering tubs & school nutrition packs available',
    description:
      '100% locally grown Nzhelele groundnuts, slow-roasted and stone-ground with a pinch of sea salt. Rich, creamy, and free from palm oil or preservatives.',
    whatsapp: '0716898421',
    image: peanutImg,
    featured: true,
    createdAt: '2026-06-03',
  },
  {
    id: 'prod-thohoyandou-mabundu',
    slug: 'thohoyandou-heritage-mabundu-maize-drink',
    businessName: 'Vhembe Heritage Beverages',
    ownerName: 'Tshifhiwa Mabasa',
    productTitle: 'Traditional Cultured Mabundu Maize Drink',
    category: 'Beverages & Maize',
    town: 'Thohoyandou',
    municipality: 'Thulamela',
    retailPriceZar: 38,
    unitLabel: '1L Chilled Bottle',
    wholesaleNote: 'Daily cold-chain drops in Thohoyandou & Malamulele',
    description:
      'Smooth, naturally fermented white-maize mabundu brewed from Vhembe small-scale grain harvests. Ready-to-drink energy staple for commuters, events, and families.',
    whatsapp: '0716898421',
    image: maizeJuiceImg,
    featured: true,
    createdAt: '2026-06-04',
  },
  {
    id: 'prod-musina-baobab',
    slug: 'musina-organic-baobab-fruit-powder',
    businessName: 'Limpopo Baobab Harvesters',
    ownerName: 'Avhapfani Ndou',
    productTitle: 'Wild-Harvested Musina Baobab Powder',
    category: 'Fresh Produce',
    town: 'Musina',
    municipality: 'Musina',
    retailPriceZar: 110,
    unitLabel: '300g Stand-Up Pouch',
    wholesaleNote: 'Export-grade 10kg sacks available on order',
    description:
      'Naturally sun-dried baobab fruit pulp ethically collected by women-led rural co-operatives across northern Vhembe. High in vitamin C, fibre, and electrolytes.',
    whatsapp: '0716898421',
    createdAt: '2026-06-05',
  },
  {
    id: 'prod-malamulele-nwenda',
    slug: 'malamulele-minwenda-heritage-textiles',
    businessName: 'Vhuhosi Heritage Weavers',
    ownerName: 'Livhuwani Tshivhase',
    productTitle: 'Hand-Finished Minwenda & Cultural Apparel',
    category: 'Crafts & Textiles',
    town: 'Malamulele',
    municipality: 'Collins Chabane',
    retailPriceZar: 380,
    unitLabel: 'Full Wrap Set',
    wholesaleNote: 'Custom bridal, choir & community delegation orders',
    description:
      'Vibrant, tailored minwenda fabrics and beaded accessories crafted by artisans in Collins Chabane with direct WhatsApp sizing consultation and nationwide courier delivery.',
    whatsapp: '0716898421',
    createdAt: '2026-06-06',
  },
];

export interface AcademyCohort {
  index: string;
  duration: string;
  title: string;
  summary: string;
}

export const ACADEMY_COHORTS: AcademyCohort[] = [
  {
    index: '01',
    duration: 'Week 1–2',
    title: 'Smartphone Product Photography & Reels',
    summary:
      'Hands-on lighting, framing, and short-form video storytelling so youth teams can shoot market-ready catalogues on everyday Android phones.',
  },
  {
    index: '02',
    duration: 'Week 3–4',
    title: 'WhatsApp Business, QR Codes & Storefronts',
    summary:
      'Building clean product pages, packaging QR stickers, and instant WhatsApp order templates that convert local foot traffic into repeat buyers.',
  },
  {
    index: '03',
    duration: 'Week 5–6',
    title: 'Field Onboarding Across Vhembe Towns',
    summary:
      'Guided placements onboarding real farmers, co-operatives, and spaza suppliers across Thulamela, Makhado, Musina, and Collins Chabane.',
  },
];

export interface SupportPackage {
  id: string;
  name: string;
  setupPrice: string;
  monthlyPrice: string;
  audience: string;
  features: string[];
  highlight?: boolean;
}

export const SUPPORT_PACKAGES: SupportPackage[] = [
  {
    id: 'pkg-directory',
    name: 'Made in Venda Directory',
    setupPrice: 'R0',
    monthlyPrice: 'Free Community Listing',
    audience: 'For emerging Vhembe farmers, home kitchens, and rural makers getting online first.',
    features: [
      'Verified listing on the Vhembe Digital Producer Portal',
      'Direct WhatsApp order link with pre-filled product details',
      'Printable storefront QR code for stalls & product labels',
      'Municipality & category search visibility across Limpopo',
    ],
  },
  {
    id: 'pkg-growth',
    name: 'Producer Storefront & QR Kit',
    setupPrice: 'R850',
    monthlyPrice: 'R150 / month managed',
    audience: 'For growing Venda brands supplying spaza shops, lodges, and regional wholesalers.',
    highlight: true,
    features: [
      'Dedicated producer micro-site & custom product catalogue',
      '100 waterproof QR stickers & market-board artwork',
      'Short-form promotional Reel produced by Vhembe Digital',
      'Monthly WhatsApp catalogue updates & buyer inquiries desk',
    ],
  },
  {
    id: 'pkg-enterprise',
    name: 'Co-op & Regional Distribution Suite',
    setupPrice: 'R2,400',
    monthlyPrice: 'R450 / month full support',
    audience: 'For agricultural co-operatives, wholesalers, and municipal enterprise hubs.',
    features: [
      'Multi-product digital storefront with wholesale price tiers',
      'Documentary-grade brand story video & social campaign',
      'Bilingual English + Tshivenda buyer onboarding funnels',
      'Priority placement on United People Made in Venda showcases',
    ],
  },
];

export interface PortalCopy {
  kicker: string;
  heroHeadline: string;
  heroSubcopy: string;
  heroPrimaryCta: string;
  heroSecondaryCta: string;
  announcementLabel: string;
  announcementTitle: string;
  announcementBody: string[];
  announcementMotto: string;
  announcementClosing: string;
  announcementCta: string;
  directoryKicker: string;
  directoryTitle: string;
  directorySubcopy: string;
  capabilitiesKicker: string;
  capabilitiesTitle: string;
  capabilitiesSubcopy: string;
  packagesKicker: string;
  packagesTitle: string;
  packagesSubcopy: string;
  registerKicker: string;
  registerTitle: string;
  registerSubcopy: string;
}

export const COPY: Record<Language, PortalCopy> = {
  en: {
    kicker: 'United People South Africa × Vhembe Digital',
    heroHeadline: 'Made in Venda, Connected to Every Buyer.',
    heroSubcopy:
      'An official digital commerce directory, QR storefront hub, and youth media desk connecting Vhembe District farmers, food makers, and artisans directly with local and national buyers.',
    heroPrimaryCta: 'Explore Made in Venda',
    heroSecondaryCta: 'List Your Product Free',
    announcementLabel: 'Official United People Community Call',
    announcementTitle: 'Building a Self-Reliant Vhembe Producer Economy',
    announcementBody: [
      'Through United People South Africa and Vhembe Digital, local farmers, honey harvesters, sauce makers, weavers, and rural co-operatives can register their products at zero cost.',
      'Every verified listing receives a scannable QR storefront link and connects directly with household and wholesale buyers across Limpopo via WhatsApp.',
    ],
    announcementMotto: '“Buy Local. Build Vhembe. Empower Our Own Producers.”',
    announcementClosing:
      'Every registered producer is verified through our Thohoyandou community desk to keep quality high and keep rands circulating inside Vhembe District.',
    announcementCta: 'Message Official Desk on WhatsApp',
    directoryKicker: 'Live District Catalogue',
    directoryTitle: 'Made in Venda Producer & Farmer Directory',
    directorySubcopy:
      'Browse verified producers across Thulamela, Makhado, Musina, and Collins Chabane. Click any listing to open its QR storefront card and order directly on WhatsApp.',
    capabilitiesKicker: 'How Vhembe Digital Works',
    capabilitiesTitle: 'Websites, QR Packaging & Youth Media Built for Local Trade',
    capabilitiesSubcopy:
      'Designed for real rural connectivity: fast mobile storefronts, scannable packaging codes, and youth-led storytelling that turns everyday Venda products into trusted regional brands.',
    packagesKicker: 'Transparent Support Tiers',
    packagesTitle: 'Start Free, Scale When Your Orders Grow',
    packagesSubcopy:
      'Every local producer qualifies for a free directory listing. Optional managed packages fund packaging QR kits, documentary Reels, and wholesale storefront setup.',
    registerKicker: 'Official Producer Onboarding',
    registerTitle: 'Register Your Made in Venda Product Today',
    registerSubcopy:
      'Submit your product details below to publish immediately on this directory preview and generate your pre-filled WhatsApp verification summary for the United People desk.',
  },
  ve: {
    kicker: 'United People South Africa × Vhembe Digital',
    heroHeadline: 'Zwo Itwa Venda, Zwi Ṱanganywa na Vharengi Vhoṱhe.',
    heroSubcopy:
      'Dairekithari ya tshidijithala ya vhabveledzi, khoudu dza QR na zwa vhudavhidzani zwa vhaswa zwi ṱanganyaho vhalimi, vhabiki na vhavhaḓi vha tshiṱiriki tsha Vhembe na vharengi nga ho livhaho.',
    heroPrimaryCta: 'Ṱolani Zwa Venda',
    heroSecondaryCta: 'Ḓiṅwaliseni Mahala',
    announcementLabel: 'Khumbelo ya Tshitshavha ya United People',
    announcementTitle: 'U Fhaṱa Ikonomi ya Vhabveledzi vha Vhembe',
    announcementBody: [
      'Nga United People South Africa na Vhembe Digital, vhalimi vha hashu, vha mutoli, vha dzisoso na zwigwada zwa mahayani vha nga ṅwalisa zwibveledzwa zwavho mahala.',
      'Mubveledzi muṅwe na muṅwe u wana khoudu ya QR ya vhengeleni nahone u rengisela vharengi nga ho livhaho kha WhatsApp.',
    ],
    announcementMotto: '“Rengani Zwa Hayani. Fhaṱani Vhembe. Khwaṱhisani Vhabveledzi Vhashu.”',
    announcementClosing:
      'Mubveledzi muṅwe na muṅwe u khwaṱhisedzwa ofisini yashu ya Thohoyandou u itela uri tshelede i dzule i tshi shuma tshiṱirikini tsha Vhembe.',
    announcementCta: 'Rumelelani Mulaedza kha WhatsApp',
    directoryKicker: 'Khathalogo ya Tshiṱiriki',
    directoryTitle: 'Vhabveledzi na Vhalimi vha Made in Venda',
    directorySubcopy:
      'Ṱolani vhabveledzi vha Thulamela, Makhado, Musina na Collins Chabane. Puṱedzani tshibveledzwa u vula khoudu ya QR na u oda nga WhatsApp.',
    capabilitiesKicker: 'Kushumele kwa Vhembe Digital',
    capabilitiesTitle: 'Webusaithi, Khoudu dza QR na Zwa Vhaswa Zwo Fhaṱelwaho Mabindu',
    capabilitiesSubcopy:
      'Zwo lugiselwa netiweke ya mahayani: maṱari a ṱavhanyaho kha founu, khoudu dza QR kha zwipaketi na dzividio dza vhaswa.',
    packagesKicker: 'Thikhedzo ya Vhabveledzi',
    packagesTitle: 'Thomani Mahala, Ni Aluwe na Dzioda Dzaṋu',
    packagesSubcopy:
      'Mubveledzi muṅwe na muṅwe u wana u ṅwaliswa mahala. Dziphakhedzhi dza thikhedzo dzi thusa nga QR stickers, dzividio na u fhaṱa vhengele ḽa inthanethe.',
    registerKicker: 'U Ṅwaliswa ha Vhabveledzi',
    registerTitle: 'Ṅwalisani Tshibveledzwa Tshaṋu Ṋamusi',
    registerSubcopy:
      'Ḓadzani fomo afha fhasi uri tshibveledzwa tshaṋu tshi vhonale zwino nahone ni rumele khwaṱhisedzo kha ofisi ya WhatsApp ya United People.',
  },
};

export function buildWhatsAppUrl(message: string, phoneOverride?: string): string {
  const raw = (phoneOverride || PARTY_CONFIG.whatsappIntl).replace(/[^0-9]/g, '');
  let normalized = raw;
  if (normalized.startsWith('0') && normalized.length === 10) {
    normalized = `27${normalized.slice(1)}`;
  } else if (!normalized) {
    normalized = PARTY_CONFIG.whatsappIntl;
  }
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}
