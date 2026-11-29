import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { useAppStore } from '../utils/store';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Car,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Crop,
  Download,
  ExternalLink,
  FileSearch,
  Globe,
  Link2,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Network,
  QrCode,
  RotateCcw,
  ScanFace,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Upload,
  UserSearch,
} from 'lucide-react';

type ToolCategory = 'photo' | 'people' | 'vehicle' | 'safety' | 'network';

interface FieldDef {
  name: string;
  label: string;
  placeholder?: string;
  required?: boolean;
  type?: 'text' | 'email' | 'password' | 'select' | 'textarea' | 'number';
  options?: { value: string; label: string }[];
  helper?: string;
}

interface ToolDef {
  id: string;
  category: ToolCategory;
  name: string;
  shortDesc: string;
  mode: 'json' | 'upload';
  accept?: string;
  maxMb?: number;
  uploadLabel?: string;
  rateNote?: string;
  fields: FieldDef[];
}

const CATEGORIES: { id: ToolCategory; label: string; icon: React.ReactNode }[] = [
  { id: 'photo', label: 'Photo & CCTV', icon: <Camera className="w-3.5 h-3.5" /> },
  { id: 'people', label: 'Family & Contacts', icon: <UserSearch className="w-3.5 h-3.5" /> },
  { id: 'vehicle', label: 'Vehicles & Transit', icon: <Car className="w-3.5 h-3.5" /> },
  { id: 'safety', label: 'Scam & Breach Guard', icon: <Shield className="w-3.5 h-3.5" /> },
  { id: 'network', label: 'Network & Privacy', icon: <Network className="w-3.5 h-3.5" /> },
];

const TOOLS: ToolDef[] = [
  // 1. Photo & CCTV
  {
    id: 'face-reverse-search',
    category: 'photo',
    name: 'Reverse Face Search',
    shortDesc: 'Crop a face from any photo or CCTV frame, check active SafetyLink missing-person alerts, and launch 1-tap multi-engine reverse face search.',
    mode: 'upload',
    accept: 'image/jpeg,image/png,image/webp',
    maxMb: 10,
    uploadLabel: 'Select face photo or CCTV snapshot (JPG, PNG, WebP — max 10MB)',
    fields: [
      {
        name: 'hint',
        label: 'Optional Area or Clothing Note',
        placeholder: 'e.g. Sandton, red jacket, last seen at taxi rank',
        required: false,
      },
    ],
  },
  {
    id: 'image-location',
    category: 'photo',
    name: 'Photo & CCTV Location Finder',
    shortDesc: 'Upload a street photo or CCTV frame to estimate where it was taken and the nearest city.',
    mode: 'upload',
    accept: 'image/*',
    maxMb: 10,
    uploadLabel: 'Select photo or CCTV snapshot (JPG, PNG, WebP — max 10MB)',
    rateNote: 'Up to 15 image location checks per hour. Results are AI-estimated.',
    fields: [],
  },
  {
    id: 'metadata-extractor',
    category: 'photo',
    name: 'Photo & File Metadata (EXIF)',
    shortDesc: 'Read embedded GPS tags, capture timestamps, camera model, and origin details from images, videos, audio, or PDFs.',
    mode: 'upload',
    accept: 'image/*,video/*,audio/*,.pdf,.doc,.docx',
    maxMb: 10,
    uploadLabel: 'Select photo, video, audio, or document (max 10MB)',
    fields: [],
  },
  {
    id: 'ai-image-detection',
    category: 'photo',
    name: 'AI Photo Authenticity Check',
    shortDesc: 'Verify whether a shared photo or tip image is real or AI-generated (1 = real, 5 = likely AI).',
    mode: 'upload',
    accept: 'image/jpeg,image/png,image/webp',
    maxMb: 5,
    uploadLabel: 'Select JPG, PNG, or WebP image (max 5MB)',
    rateNote: 'Up to 10 checks per 6 hours.',
    fields: [],
  },
  {
    id: 'qr-code-decoder',
    category: 'photo',
    name: 'QR Code Safe Scanner',
    shortDesc: 'Upload a QR code image to inspect its destination link safely before opening it.',
    mode: 'upload',
    accept: 'image/jpeg,image/png,image/gif',
    maxMb: 5,
    uploadLabel: 'Select QR code image (JPG, PNG, GIF — max 5MB)',
    fields: [],
  },

  // 2. Find & Reconnect
  {
    id: 'username-search',
    category: 'people',
    name: 'Public Handle Finder (50+ Sites)',
    shortDesc: 'Check where a public handle or username appears across 50+ social and community platforms to help reconnect.',
    mode: 'json',
    fields: [
      {
        name: 'username',
        label: 'Public Username / Handle',
        placeholder: 'e.g. jane_doe (without @)',
        required: true,
      },
    ],
  },
  {
    id: 'profile-analyzer',
    category: 'people',
    name: 'Deep Public Profile Lookup (350+ Sites)',
    shortDesc: 'Search hundreds of public social networks and forums for matching public accounts.',
    mode: 'json',
    fields: [
      {
        name: 'username',
        label: 'Public Username / Handle',
        placeholder: 'e.g. jane_doe',
        required: true,
      },
    ],
  },
  {
    id: 'reverse-email',
    category: 'people',
    name: 'Email-Linked Public Accounts',
    shortDesc: 'Discover which public platforms an email address is registered on to help verify or reach a contact.',
    mode: 'json',
    fields: [
      {
        name: 'email',
        label: 'Email Address',
        type: 'email',
        placeholder: 'contact@example.com',
        required: true,
      },
    ],
  },
  {
    id: 'telegram-channel',
    category: 'people',
    name: 'Public Telegram Channel Info',
    shortDesc: 'View public metadata and recent messages from a public community Telegram channel.',
    mode: 'json',
    fields: [
      {
        name: 'handle',
        label: 'Channel Handle',
        placeholder: 'e.g. localalerts (no @ or t.me/)',
        required: true,
      },
    ],
  },
  {
    id: 'telegram-search',
    category: 'people',
    name: 'Public Telegram Channel Search',
    shortDesc: 'Find public Telegram channels by keyword (e.g. missing alerts, neighborhood watch).',
    mode: 'json',
    fields: [
      {
        name: 'query',
        label: 'Search Keyword(s)',
        placeholder: 'e.g. missing person alerts',
        required: true,
      },
    ],
  },
  {
    id: 'telegram-message',
    category: 'people',
    name: 'Public Telegram Post Lookup',
    shortDesc: 'Fetch text, timestamp, views, and media from a single public t.me post URL.',
    mode: 'json',
    fields: [
      {
        name: 'url',
        label: 'Telegram Post URL',
        placeholder: 'https://t.me/channelname/123',
        required: true,
      },
    ],
  },
  {
    id: 'telegram-media',
    category: 'people',
    name: 'Public Telegram Media & Links',
    shortDesc: 'List public photos, links, hashtags, and mentions from a public Telegram channel.',
    mode: 'json',
    fields: [
      {
        name: 'handle',
        label: 'Channel Handle',
        placeholder: 'e.g. localalerts',
        required: true,
      },
    ],
  },

  // 3. Vehicle & Transit
  {
    id: 'vin-lookup',
    category: 'vehicle',
    name: 'Vehicle VIN & Safety Recall Check',
    shortDesc: 'Decode any 17-character VIN via NHTSA records to verify make, model, origin, and open safety recalls.',
    mode: 'json',
    fields: [
      {
        name: 'vin',
        label: '17-Character VIN',
        placeholder: 'e.g. 1HGCM82633A004352 (no I, O, or Q)',
        required: true,
      },
    ],
  },
  {
    id: 'us-aircraft',
    category: 'vehicle',
    name: 'Aircraft Tail (N-Number) Lookup',
    shortDesc: 'Check FAA public registry details, airworthiness, and owner-of-record for US-registered aircraft.',
    mode: 'json',
    fields: [
      {
        name: 'nNumber',
        label: 'US N-Number Tail Code',
        placeholder: 'e.g. N737AS',
        required: true,
      },
    ],
  },
  {
    id: 'vessel-lookup',
    category: 'vehicle',
    name: 'Maritime Vessel (IMO / MMSI) Lookup',
    shortDesc: 'Look up public maritime registry identity, flag, dimensions, and operator by 7-digit IMO or 9-digit MMSI.',
    mode: 'json',
    fields: [
      {
        name: 'identifier',
        label: '7-Digit IMO or 9-Digit MMSI',
        placeholder: 'e.g. 9395044',
        required: true,
      },
    ],
  },

  // 4. Link & Breach Safety
  {
    id: 'url-unshortener',
    category: 'safety',
    name: 'Short Link Unshortener & Phishing Check',
    shortDesc: 'Expand shortened URLs (bit.ly, tinyurl, etc.) to inspect every redirect and check phishing safety.',
    mode: 'json',
    fields: [
      {
        name: 'url',
        label: 'Shortened URL',
        placeholder: 'e.g. https://bit.ly/example',
        required: true,
      },
    ],
  },
  {
    id: 'email-breach',
    category: 'safety',
    name: 'Email Data Breach Scanner',
    shortDesc: 'Check whether an email address has been exposed in known public data breaches.',
    mode: 'json',
    fields: [
      {
        name: 'email',
        label: 'Email Address',
        type: 'email',
        placeholder: 'name@example.com',
        required: true,
      },
    ],
  },
  {
    id: 'email-validator',
    category: 'safety',
    name: 'Detailed Breach History (Email)',
    shortDesc: 'Retrieve full breach timeline, affected platforms, and exposed data classes for an email.',
    mode: 'json',
    fields: [
      {
        name: 'email',
        label: 'Email Address',
        type: 'email',
        placeholder: 'name@example.com',
        required: true,
      },
    ],
  },
  {
    id: 'email-exists',
    category: 'safety',
    name: 'Quick Breach Existence Check',
    shortDesc: 'Fast yes/no check for whether an email appears in known breach databases.',
    mode: 'json',
    fields: [
      {
        name: 'email',
        label: 'Email Address',
        type: 'email',
        placeholder: 'name@example.com',
        required: true,
      },
    ],
  },
  {
    id: 'disposable-email',
    category: 'safety',
    name: 'Burner / Disposable Email Detector',
    shortDesc: 'Verify whether an email comes from a temporary or disposable scam inbox provider.',
    mode: 'json',
    fields: [
      {
        name: 'email',
        label: 'Email Address',
        type: 'email',
        placeholder: 'sender@tempmail.com',
        required: true,
      },
    ],
  },
  {
    id: 'password-breach',
    category: 'safety',
    name: 'Password Leak Check',
    shortDesc: 'Check if a password has appeared in public breach dumps (never stored or logged).',
    mode: 'json',
    fields: [
      {
        name: 'password',
        label: 'Password to Check',
        type: 'password',
        placeholder: 'Enter password to verify exposure count',
        required: true,
      },
    ],
  },
  {
    id: 'ransomware-exposure',
    category: 'safety',
    name: 'Ransomware Exposure Check',
    shortDesc: 'Check if a domain, email, or organization appears in known ransomware leak databases.',
    mode: 'json',
    fields: [
      {
        name: 'query',
        label: 'Domain, Email, or Organization',
        placeholder: 'e.g. example.com',
        required: true,
      },
    ],
  },
  {
    id: 'dark-web-link',
    category: 'safety',
    name: 'Onion (.onion) Link Validator',
    shortDesc: 'Validate v2/v3 .onion format and check whether an address appears in indexed listings.',
    mode: 'json',
    fields: [
      {
        name: 'url',
        label: '.onion Address',
        placeholder: 'e.g. example.onion',
        required: true,
      },
    ],
  },

  // 5. Web, Network & Privacy
  {
    id: 'ip-geolocation',
    category: 'network',
    name: 'IP Address Location Lookup',
    shortDesc: 'Look up country, city, ISP, network ASN, and approximate coordinates for an IPv4 or IPv6 address.',
    mode: 'json',
    fields: [
      {
        name: 'ip',
        label: 'IP Address',
        placeholder: 'e.g. 8.8.8.8',
        required: true,
      },
    ],
  },
  {
    id: 'mac-lookup',
    category: 'network',
    name: 'Device MAC Vendor Lookup',
    shortDesc: 'Identify the manufacturer and OUI vendor details from a hardware MAC address.',
    mode: 'json',
    fields: [
      {
        name: 'macAddress',
        label: 'MAC Address',
        placeholder: 'e.g. 00:1A:2B:3C:4D:5E',
        required: true,
      },
    ],
  },
  {
    id: 'whois',
    category: 'network',
    name: 'Domain WHOIS Lookup',
    shortDesc: 'Retrieve domain registrar, registration dates, name servers, and public WHOIS details.',
    mode: 'json',
    fields: [
      {
        name: 'domain',
        label: 'Domain Name',
        placeholder: 'e.g. example.com',
        required: true,
      },
    ],
  },
  {
    id: 'dns-lookup',
    category: 'network',
    name: 'DNS Records Lookup',
    shortDesc: 'Fetch A, AAAA, MX, NS, TXT, and SOA records for any domain.',
    mode: 'json',
    fields: [
      {
        name: 'domain',
        label: 'Domain Name',
        placeholder: 'e.g. example.com',
        required: true,
      },
    ],
  },
  {
    id: 'ssl-certificate',
    category: 'network',
    name: 'SSL/TLS Certificate Inspector',
    shortDesc: 'Check website certificate validity, issuer, expiry countdown, and TLS cipher security.',
    mode: 'json',
    fields: [
      {
        name: 'domain',
        label: 'Domain Name',
        placeholder: 'e.g. example.com',
        required: true,
      },
    ],
  },
  {
    id: 'http-headers',
    category: 'network',
    name: 'Website Security Headers',
    shortDesc: 'Grade a website on HSTS, CSP, X-Frame-Options, and other security headers.',
    mode: 'json',
    fields: [
      {
        name: 'url',
        label: 'Website URL or Domain',
        placeholder: 'e.g. example.com',
        required: true,
      },
    ],
  },
  {
    id: 'tech-stack',
    category: 'network',
    name: 'Website Technology Detector',
    shortDesc: 'Detect frameworks, hosting, CDN, and CMS behind a website.',
    mode: 'json',
    fields: [
      {
        name: 'url',
        label: 'Website URL or Domain',
        placeholder: 'e.g. example.com',
        required: true,
      },
    ],
  },
  {
    id: 'subdomains',
    category: 'network',
    name: 'Subdomain Discovery',
    shortDesc: 'Scan active subdomains for a domain using common (top200) or full patterns.',
    mode: 'json',
    fields: [
      {
        name: 'domain',
        label: 'Domain Name',
        placeholder: 'e.g. example.com',
        required: true,
      },
      {
        name: 'mode',
        label: 'Scan Mode',
        type: 'select',
        options: [
          { value: 'top200', label: 'Fast (Top 200 patterns)' },
          { value: 'full', label: 'Deep (Full scan)' },
        ],
      },
    ],
  },
  {
    id: 'wayback-search',
    category: 'network',
    name: 'Web Archive History (Wayback)',
    shortDesc: 'Search historical Internet Archive snapshots of a URL with optional date range.',
    mode: 'json',
    rateNote: 'Up to 10 requests per minute.',
    fields: [
      { name: 'url', label: 'Website URL', placeholder: 'e.g. example.com', required: true },
      { name: 'from', label: 'From Date (optional, YYYYMMDD)', placeholder: 'e.g. 20240101' },
      { name: 'to', label: 'To Date (optional, YYYYMMDD)', placeholder: 'e.g. 20261231' },
      { name: 'limit', label: 'Max Snapshots (optional, 1–2000)', type: 'number', placeholder: '50' },
    ],
  },
  {
    id: 'wayback-closest',
    category: 'network',
    name: 'Closest Archived Snapshot',
    shortDesc: 'Retrieve the closest Wayback Machine snapshot to a specific date.',
    mode: 'json',
    fields: [
      { name: 'url', label: 'Website URL', placeholder: 'e.g. example.com', required: true },
      { name: 'timestamp', label: 'Target Date (optional, YYYYMMDD)', placeholder: 'e.g. 20250115' },
    ],
  },
  {
    id: 'wallet-tracker',
    category: 'network',
    name: 'Crypto Wallet Tracker',
    shortDesc: 'Inspect public balance and recent transactions for BTC, ETH, and major wallets (useful for scam verification).',
    mode: 'json',
    fields: [
      {
        name: 'address',
        label: 'Wallet Address',
        placeholder: 'e.g. 0x742d35Cc6634C0532925a3b844Bc9e7595f0bEb',
        required: true,
      },
    ],
  },
  {
    id: 'transaction-viewer',
    category: 'network',
    name: 'Blockchain Transaction Inspector',
    shortDesc: 'Inspect sender, recipient, USD value, and status for BTC, ETH, or SOL transaction hashes.',
    mode: 'json',
    fields: [
      {
        name: 'hash',
        label: 'Transaction Hash',
        placeholder: '0x... / 64-char BTC / base58 SOL',
        required: true,
      },
    ],
  },
  {
    id: 'ai-dork-builder',
    category: 'network',
    name: 'Smart Search Query Builder',
    shortDesc: 'Generate precise public search queries to locate public records, documents, or pages.',
    mode: 'json',
    fields: [
      {
        name: 'query',
        label: 'What are you looking for?',
        placeholder: 'e.g. public missing person notices in Gauteng',
        required: true,
      },
      {
        name: 'category',
        label: 'Focus (optional)',
        type: 'select',
        options: [
          { value: '', label: 'General' },
          { value: 'files', label: 'Public Files' },
          { value: 'directories', label: 'Directories' },
          { value: 'sensitive_info', label: 'Exposed Info' },
          { value: 'login_pages', label: 'Login Pages' },
          { value: 'vulnerabilities', label: 'Security Checks' },
        ],
      },
    ],
  },
  {
    id: 'file-encryptor',
    category: 'network',
    name: 'File Privacy Encryptor / Decryptor',
    shortDesc: 'Protect sensitive PDFs, documents, or photos before sharing, or decrypt previously protected files.',
    mode: 'upload',
    accept: 'image/*,.pdf,.doc,.docx',
    maxMb: 10,
    uploadLabel: 'Select PDF, DOC, or image (max 10MB)',
    fields: [
      {
        name: 'operation',
        label: 'Action',
        type: 'select',
        options: [
          { value: 'encrypt', label: 'Encrypt File' },
          { value: 'decrypt', label: 'Decrypt File' },
        ],
      },
    ],
  },
  {
    id: 'steganography-encode',
    category: 'network',
    name: 'Hide Emergency Note in Image',
    shortDesc: 'Embed a private note (e.g. guardian phone or medical info) invisibly inside an image.',
    mode: 'upload',
    accept: 'image/jpeg,image/png,image/bmp',
    maxMb: 10,
    uploadLabel: 'Select JPG, PNG, or BMP image (max 10MB)',
    fields: [
      {
        name: 'message',
        label: 'Private Note to Embed',
        type: 'textarea',
        placeholder: 'Enter message or emergency contact note...',
        required: true,
      },
      {
        name: 'password',
        label: 'Optional Passcode',
        type: 'password',
        placeholder: 'Optional password to lock the hidden note',
      },
    ],
  },
  {
    id: 'steganography-decode',
    category: 'network',
    name: 'Read Hidden Note from Image',
    shortDesc: 'Extract a hidden note embedded inside a previously encoded image.',
    mode: 'upload',
    accept: 'image/jpeg,image/png,image/bmp',
    maxMb: 10,
    uploadLabel: 'Select encoded JPG, PNG, or BMP image (max 10MB)',
    fields: [
      {
        name: 'password',
        label: 'Passcode (if locked)',
        type: 'password',
        placeholder: 'Leave blank if no password was set',
      },
    ],
  },
];

function isSafeHttpUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

function formatScalar(val: unknown): string {
  if (val === null || val === undefined) return '—';
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && 'rawValue' in (val as any)) {
    return String((val as any).rawValue);
  }
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

interface SafetyIntelToolkitProps {
  activeApiOrigin?: string;
}

interface FeaturedCard {
  id: string;
  toolId: string;
  category: ToolCategory;
  title: string;
  subtitle: string;
  actionHint: string;
  gradient: string;
  iconBg: string;
  icon: React.ReactNode;
}

const FEATURED_CARDS: FeaturedCard[] = [
  {
    id: 'reverse-face',
    toolId: 'face-reverse-search',
    category: 'photo',
    title: 'Reverse Face Search',
    subtitle: 'Crop a face, match SafetyLink alerts, and search Google Lens, Yandex, FaceCheck & PimEyes.',
    actionHint: 'Upload face photo',
    gradient: 'from-cyan-500/20 via-emerald-500/10 to-transparent dark:from-cyan-500/25 dark:via-emerald-900/15 dark:to-transparent',
    iconBg: 'bg-cyan-600 text-white shadow-cyan-600/25',
    icon: <ScanFace className="w-6 h-6" />,
  },
  {
    id: 'locate-photo',
    toolId: 'image-location',
    category: 'photo',
    title: 'Locate a Photo or CCTV',
    subtitle: 'Drop any street photo or camera snapshot to pinpoint where it was taken.',
    actionHint: 'Upload image',
    gradient: 'from-emerald-500/15 via-teal-500/5 to-transparent dark:from-emerald-500/20 dark:via-teal-900/10 dark:to-transparent',
    iconBg: 'bg-emerald-600 text-white shadow-emerald-600/25',
    icon: <MapPin className="w-6 h-6" />,
  },
  {
    id: 'find-person',
    toolId: 'username-search',
    category: 'people',
    title: 'Find Someone Online',
    subtitle: 'Search a name or handle across 50+ social apps to help family reconnect.',
    actionHint: 'Search handle',
    gradient: 'from-sky-500/15 via-blue-500/5 to-transparent dark:from-sky-500/20 dark:via-blue-900/10 dark:to-transparent',
    iconBg: 'bg-sky-600 text-white shadow-sky-600/25',
    icon: <UserSearch className="w-6 h-6" />,
  },
  {
    id: 'check-link',
    toolId: 'url-unshortener',
    category: 'safety',
    title: 'Check a Link or QR Code',
    subtitle: 'Preview where a suspicious link or QR code really leads before tapping it.',
    actionHint: 'Inspect safely',
    gradient: 'from-amber-500/15 via-orange-500/5 to-transparent dark:from-amber-500/20 dark:via-orange-900/10 dark:to-transparent',
    iconBg: 'bg-amber-500 text-white shadow-amber-500/25',
    icon: <QrCode className="w-6 h-6" />,
  },
  {
    id: 'email-safety',
    toolId: 'email-breach',
    category: 'safety',
    title: 'Email & Leak Guard',
    subtitle: 'Check if an email address or password has appeared in any public data leak.',
    actionHint: 'Check email',
    gradient: 'from-rose-500/15 via-red-500/5 to-transparent dark:from-rose-500/20 dark:via-red-900/10 dark:to-transparent',
    iconBg: 'bg-rose-600 text-white shadow-rose-600/25',
    icon: <Mail className="w-6 h-6" />,
  },
  {
    id: 'check-vehicle',
    toolId: 'vin-lookup',
    category: 'vehicle',
    title: 'Verify a Vehicle',
    subtitle: 'Enter a 17-character VIN to check car make, model, origin, and safety recalls.',
    actionHint: 'Decode VIN',
    gradient: 'from-indigo-500/15 via-blue-500/5 to-transparent dark:from-indigo-500/20 dark:via-blue-900/10 dark:to-transparent',
    iconBg: 'bg-indigo-600 text-white shadow-indigo-600/25',
    icon: <Car className="w-6 h-6" />,
  },
  {
    id: 'real-or-ai',
    toolId: 'ai-image-detection',
    category: 'photo',
    title: 'Real or Fake Photo?',
    subtitle: 'Check whether an image is a real camera photo, AI-generated, or has GPS EXIF.',
    actionHint: 'Scan image',
    gradient: 'from-violet-500/15 via-fuchsia-500/5 to-transparent dark:from-violet-500/20 dark:via-fuchsia-900/10 dark:to-transparent',
    iconBg: 'bg-violet-600 text-white shadow-violet-600/25',
    icon: <Camera className="w-6 h-6" />,
  },
];

const QUICK_EXAMPLES: Record<string, { label: string; values: Record<string, string> }> = {
  'username-search': { label: 'Try "github"', values: { username: 'github' } },
  'profile-analyzer': { label: 'Try "github"', values: { username: 'github' } },
  'vin-lookup': { label: 'Try sample Honda VIN', values: { vin: '1HGCM82633A004352' } },
  'url-unshortener': { label: 'Try safetylink.online', values: { url: 'https://safetylink.online' } },
  'ip-geolocation': { label: 'Try 8.8.8.8', values: { ip: '8.8.8.8' } },
  whois: { label: 'Try safetylink.online', values: { domain: 'safetylink.online' } },
  'ssl-certificate': { label: 'Try safetylink.online', values: { domain: 'safetylink.online' } },
};

function detectSmartQuery(raw: string): { toolId: string; category: ToolCategory; params: Record<string, string>; label: string } {
  const input = raw.trim();
  if (/^https?:\/\//i.test(input) || /\b(bit\.ly|tinyurl\.com|t\.co|goo\.gl)\//i.test(input)) {
    const normalized = /^https?:\/\//i.test(input) ? input : `https://${input}`;
    if (/t\.me\/[^/]+\/\d+/i.test(normalized)) {
      return { toolId: 'telegram-message', category: 'people', params: { url: normalized }, label: 'Telegram Post' };
    }
    return { toolId: 'url-unshortener', category: 'safety', params: { url: normalized }, label: 'Safe Link Check' };
  }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input)) {
    return { toolId: 'reverse-email', category: 'people', params: { email: input }, label: 'Email Accounts' };
  }
  if (/^[A-HJ-NPR-Z0-9]{17}$/i.test(input)) {
    return { toolId: 'vin-lookup', category: 'vehicle', params: { vin: input.toUpperCase() }, label: 'Vehicle VIN' };
  }
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(input)) {
    return { toolId: 'ip-geolocation', category: 'network', params: { ip: input }, label: 'IP Location' };
  }
  if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(input) && !input.startsWith('@')) {
    return { toolId: 'whois', category: 'network', params: { domain: input.toLowerCase() }, label: 'Website Check' };
  }
  return {
    toolId: 'username-search',
    category: 'people',
    params: { username: input.replace(/^@+/, '') },
    label: 'Handle Search',
  };
}

export const SafetyIntelToolkit: React.FC<SafetyIntelToolkitProps> = ({ activeApiOrigin = '' }) => {
  const [viewMode, setViewMode] = useState<'HOME' | 'TOOL'>('HOME');
  const [showAllDrawer, setShowAllDrawer] = useState(false);
  const [toolFilterQuery, setToolFilterQuery] = useState('');
  const [smartInput, setSmartInput] = useState('');
  const [category, setCategory] = useState<ToolCategory>('photo');
  const [selectedToolId, setSelectedToolId] = useState<string>('image-location');
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [filePreviewUrl, setFilePreviewUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    tool: string;
    data: any;
    coordinates?: { lat: number; lng: number } | null;
    fetchedAt: number;
  } | null>(null);
  const [showRawJson, setShowRawJson] = useState(false);
  const [serviceConfigured, setServiceConfigured] = useState<boolean | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [cropZoom, setCropZoom] = useState<number>(1.35);
  const [cropOffsetX, setCropOffsetX] = useState<number>(0);
  const [cropOffsetY, setCropOffsetY] = useState<number>(-8);
  const [croppedFaceUrl, setCroppedFaceUrl] = useState<string | null>(null);
  const [croppedFaceBlob, setCroppedFaceBlob] = useState<Blob | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const categoryTools = useMemo(() => TOOLS.filter((t) => t.category === category), [category]);
  const activeTool = useMemo(
    () => TOOLS.find((t) => t.id === selectedToolId) || categoryTools[0],
    [selectedToolId, categoryTools]
  );

  const filteredAllTools = useMemo(() => {
    const q = toolFilterQuery.trim().toLowerCase();
    const list = q ? TOOLS : categoryTools;
    if (!q) return list;
    return list.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.shortDesc.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q)
    );
  }, [toolFilterQuery, categoryTools]);

  const resolveCandidates = () => {
    const customBase = (useAppStore.getState().customBackendUrl || '').trim().replace(/\/+$/, '');
    const cleanActive = (activeApiOrigin || '').trim().replace(/\/+$/, '');
    if (Capacitor.isNativePlatform()) {
      return [
        cleanActive,
        customBase || 'https://api.safetylink.online',
        'https://safetylink-api.tshilidzi-mukwevho54.workers.dev',
      ].filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i);
    }
    // On web & local preview, always prefer same-origin ('') first so /api/intel/* hits the active Express server
    // before falling back to remote Worker origins.
    return [
      '',
      cleanActive,
      customBase,
      'https://api.safetylink.online',
      'https://safetylink-api.tshilidzi-mukwevho54.workers.dev',
    ].filter((v, i, arr) => (v === '' || Boolean(v)) && arr.indexOf(v) === i);
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      for (const base of resolveCandidates()) {
        try {
          const res = await fetch(`${base}/api/intel/status`);
          if (res.ok) {
            const json = await res.json().catch(() => ({}));
            if (!cancelled && typeof json.configured === 'boolean') {
              setServiceConfigured(json.configured);
              return;
            }
          }
        } catch {
          // try next backend candidate
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeApiOrigin]);

  useEffect(() => {
    return () => {
      if (filePreviewUrl) URL.revokeObjectURL(filePreviewUrl);
    };
  }, [filePreviewUrl]);

  const selectCategory = (cat: ToolCategory) => {
    setCategory(cat);
    const first = TOOLS.find((t) => t.category === cat);
    if (first) selectTool(first);
  };

  const selectTool = (tool: ToolDef, presetValues?: Record<string, string>) => {
    setCategory(tool.category);
    setSelectedToolId(tool.id);
    setViewMode('TOOL');
    setError(null);
    setResult(null);
    setShowRawJson(false);
    setSelectedFile(null);
    setCroppedFaceUrl(null);
    setCroppedFaceBlob(null);
    setCropZoom(1.35);
    setCropOffsetX(0);
    setCropOffsetY(-8);
    if (filePreviewUrl) {
      URL.revokeObjectURL(filePreviewUrl);
      setFilePreviewUrl(null);
    }
    const defaults: Record<string, string> = {};
    for (const f of tool.fields) {
      if (presetValues && f.name in presetValues) {
        defaults[f.name] = presetValues[f.name];
      } else if (f.type === 'select' && f.options && f.options.length > 0) {
        defaults[f.name] = f.options[0].value;
      } else {
        defaults[f.name] = '';
      }
    }
    setFormValues(defaults);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] || null;
    setError(null);
    setCroppedFaceUrl(null);
    setCroppedFaceBlob(null);
    setCropZoom(1.35);
    setCropOffsetX(0);
    setCropOffsetY(-8);
    if (filePreviewUrl) {
      URL.revokeObjectURL(filePreviewUrl);
      setFilePreviewUrl(null);
    }
    if (!f) {
      setSelectedFile(null);
      return;
    }
    const maxBytes = (activeTool.maxMb || 10) * 1024 * 1024;
    if (f.size > maxBytes) {
      setSelectedFile(null);
      setError(`Selected file is too large. Maximum size for this tool is ${activeTool.maxMb || 10}MB.`);
      return;
    }
    setSelectedFile(f);
    if (f.type.startsWith('image/')) {
      setFilePreviewUrl(URL.createObjectURL(f));
    }
  };

  const generateCroppedFacePng = (imageSrc: string, zoom: number, offsetX: number, offsetY: number): Promise<{ dataUrl: string; blob: Blob }> =>
    new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const size = 512;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas unavailable'));
          return;
        }
        ctx.fillStyle = '#020617';
        ctx.fillRect(0, 0, size, size);

        const baseScale = Math.max(size / img.naturalWidth, size / img.naturalHeight);
        const drawW = img.naturalWidth * baseScale * zoom;
        const drawH = img.naturalHeight * baseScale * zoom;
        const dx = (size - drawW) / 2 + (offsetX / 100) * size;
        const dy = (size - drawH) / 2 + (offsetY / 100) * size;

        ctx.drawImage(img, dx, dy, drawW, drawH);
        const dataUrl = canvas.toDataURL('image/png');
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error('Could not export cropped face'));
              return;
            }
            resolve({ dataUrl, blob });
          },
          'image/png',
          0.95
        );
      };
      img.onerror = () => reject(new Error('Unable to load image for face crop'));
      img.src = imageSrc;
    });

  const handleCopyCroppedFace = async () => {
    if (!croppedFaceBlob) return;
    try {
      const ClipboardItemCtor = (window as any).ClipboardItem;
      if (navigator.clipboard?.write && ClipboardItemCtor) {
        await navigator.clipboard.write([new ClipboardItemCtor({ 'image/png': croppedFaceBlob })]);
        setCopiedKey('face-crop');
        setTimeout(() => setCopiedKey(null), 2000);
        return;
      }
    } catch {
      // Fallback to download if clipboard image write is restricted
    }
    handleDownloadCroppedFace();
  };

  const handleDownloadCroppedFace = () => {
    if (!croppedFaceUrl) return;
    const a = document.createElement('a');
    a.href = croppedFaceUrl;
    a.download = `safetylink-face-crop-${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setCopiedKey('face-download');
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleCopy = (text: string, key: string) => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        setCopiedKey(key);
        setTimeout(() => setCopiedKey(null), 1800);
      }).catch(() => {});
    }
  };

  const runToolWithParams = async (toolDef: ToolDef, paramsToSend: Record<string, string>, fileToSend: File | null) => {
    setError(null);
    setResult(null);
    setShowRawJson(false);

    if (toolDef.mode === 'upload' && !fileToSend) {
      setError('Please tap the upload area to choose a photo or file first.');
      return;
    }

    for (const f of toolDef.fields) {
      if (f.required && !(paramsToSend[f.name] || '').trim()) {
        setError(`Please enter ${f.label}.`);
        return;
      }
    }

    // Dedicated Reverse Face Search pipeline (Smart Face Crop + SafetyLink Alerts + Multi-Engine)
    if (toolDef.id === 'face-reverse-search' && fileToSend && filePreviewUrl) {
      setLoading(true);
      try {
        const { dataUrl, blob } = await generateCroppedFacePng(filePreviewUrl, cropZoom, cropOffsetX, cropOffsetY);
        setCroppedFaceUrl(dataUrl);
        setCroppedFaceBlob(blob);

        let lastErr = 'Unable to run Reverse Face Search right now.';
        let succeeded = false;
        for (const base of resolveCandidates()) {
          try {
            const res = await fetch(`${base}/api/intel/face-match`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                imageBase64: dataUrl,
                mimeType: 'image/png',
                hint: (paramsToSend.hint || '').trim(),
              }),
            });
            const json = await res.json().catch(() => null);
            if (res.ok && json?.ok) {
              setResult({
                tool: 'face-reverse-search',
                data: json.data,
                coordinates: null,
                fetchedAt: json.fetchedAt || Date.now(),
              });
              succeeded = true;
              break;
            }
            if (res.status === 404 || res.status === 405 || res.status >= 500) {
              if (json?.error) lastErr = json.error;
              continue;
            }
            lastErr = json?.error || `Request returned HTTP ${res.status}`;
            break;
          } catch (err: any) {
            lastErr = err?.message || lastErr;
          }
        }
        if (!succeeded) {
          // Even if offline, still deliver the cropped face + 1-tap multi-engine links cleanly!
          setResult({
            tool: 'face-reverse-search',
            data: {
              summary: 'Face cropped locally. Use Copy Cropped Face or Download Crop to search immediately on any reverse face engine below.',
              visualCues: [],
              searchKeywords: [],
              safetyLinkMatches: [],
              engines: [
                { id: 'google-lens', name: 'Google Lens', desc: 'Best all-round reverse image & visual match', url: 'https://lens.google.com/' },
                { id: 'yandex-images', name: 'Yandex Images', desc: 'Strong facial & clothing visual match', url: 'https://yandex.com/images/' },
                { id: 'facecheck-id', name: 'FaceCheck.ID', desc: 'Dedicated reverse face search engine', url: 'https://facecheck.id/' },
                { id: 'pimeyes', name: 'PimEyes', desc: 'Public web face index lookup', url: 'https://pimeyes.com/en' },
                { id: 'bing-visual', name: 'Bing Visual Search', desc: 'Alternative reverse photo lookup', url: 'https://www.bing.com/visualsearch' },
              ],
            },
            coordinates: null,
            fetchedAt: Date.now(),
          });
          if (lastErr) console.warn('[SafetyCheck:face-match]', lastErr);
        }
      } catch (err: any) {
        setError(err?.message || 'Could not crop this photo.');
      } finally {
        setLoading(false);
      }
      return;
    }

    setLoading(true);
    try {
      const payload: Record<string, unknown> = {
        tool: toolDef.id,
        params: { ...paramsToSend },
      };

      if (toolDef.mode === 'upload' && fileToSend) {
        const base64 = await readFileAsBase64(fileToSend);
        payload.file = {
          name: fileToSend.name,
          mimeType: fileToSend.type || 'application/octet-stream',
          base64,
        };
      }

      let lastErr = 'Unable to complete this check right now. Please try again.';
      let succeeded = false;

      for (const base of resolveCandidates()) {
        try {
          const res = await fetch(`${base}/api/intel/lookup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const json = await res.json().catch(() => null);
          if (res.ok && json?.ok) {
            setResult({
              tool: toolDef.id,
              data: json.data,
              coordinates: json.coordinates || null,
              fetchedAt: json.fetchedAt || Date.now(),
            });
            setServiceConfigured(true);
            succeeded = true;
            if (toolDef.id === 'password-breach') {
              setFormValues((prev) => ({ ...prev, password: '' }));
            }
            break;
          }
          if (json?.configured === false) {
            setServiceConfigured(false);
          }
          // If this candidate returned 404/405/5xx (e.g. undeployed Worker), try the next candidate!
          if (res.status === 404 || res.status === 405 || res.status >= 500) {
            if (json?.error) lastErr = json.error;
            continue;
          }
          lastErr = json?.error || `Request returned HTTP ${res.status}`;
          if (json && typeof json === 'object' && 'ok' in json && res.status >= 400 && res.status < 500) {
            break;
          }
        } catch (err: any) {
          lastErr = err?.message || lastErr;
        }
      }

      if (!succeeded) {
        setError(lastErr);
      }
    } catch (err: any) {
      setError(err?.message || 'Could not process this check.');
    } finally {
      setLoading(false);
    }
  };

  const handleRunTool = async (e: React.FormEvent) => {
    e.preventDefault();
    await runToolWithParams(activeTool, formValues, selectedFile);
  };

  const handleSmartSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = smartInput.trim();
    if (!trimmed) return;
    const detected = detectSmartQuery(trimmed);
    const targetTool = TOOLS.find((t) => t.id === detected.toolId);
    if (!targetTool) return;
    selectTool(targetTool, detected.params);
    await runToolWithParams(targetTool, detected.params, null);
  };

  const renderStructuredResult = () => {
    if (!result) return null;
    const { tool, data, coordinates } = result;

    // 1. Coordinates map button (Image Location / IP Geo / EXIF GPS)
    const gpsCoords =
      coordinates ||
      (data && typeof data === 'object' && typeof data.lat === 'number' && typeof data.lon === 'number'
        ? { lat: data.lat, lng: data.lon }
        : data && typeof data === 'object' && typeof data.GPSLatitude === 'number' && typeof data.GPSLongitude === 'number'
        ? { lat: data.GPSLatitude, lng: data.GPSLongitude }
        : null);

    const mapLink = gpsCoords
      ? `https://www.google.com/maps?q=${encodeURIComponent(`${gpsCoords.lat},${gpsCoords.lng}`)}`
      : null;

    // 1b. Reverse Face Search structured results (Cropped Face + 1-Tap Engines + SafetyLink Alerts Match)
    if (tool === 'face-reverse-search' && data && typeof data === 'object') {
      const cues: string[] = Array.isArray(data.visualCues) ? data.visualCues : [];
      const matches: any[] = Array.isArray(data.safetyLinkMatches) ? data.safetyLinkMatches : [];
      const engines: any[] = Array.isArray(data.engines) ? data.engines : [];

      return (
        <div className="space-y-5">
          {/* Cropped Face Action Bar */}
          {croppedFaceUrl && (
            <div className="p-4 rounded-2xl border border-cyan-500/30 bg-cyan-500/5 flex flex-col sm:flex-row items-center gap-4">
              <img
                src={croppedFaceUrl}
                alt="Cropped face ready for reverse search"
                className="w-24 h-24 rounded-2xl object-cover border-2 border-cyan-400/50 shadow-lg shrink-0"
              />
              <div className="flex-1 text-center sm:text-left space-y-2 min-w-0">
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  Cropped Face Ready
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {data.summary || 'Tap Copy or Download, then launch any reverse face engine below and paste/upload your cropped face.'}
                </p>
                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleCopyCroppedFace}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copiedKey === 'face-crop' ? 'Face Copied to Clipboard!' : 'Copy Cropped Face'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadCroppedFace}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {copiedKey === 'face-download' ? 'Saved PNG' : 'Download Crop'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 1-Tap Multi-Engine Reverse Face Search */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                1-Tap Reverse Face Search Engines
              </h4>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Copies face automatically when launched
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {engines.map((eng: any) => (
                <a
                  key={eng.id}
                  href={eng.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    handleCopyCroppedFace();
                  }}
                  className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#071124] hover:border-cyan-500/60 transition-all flex items-center justify-between gap-3 group"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-cyan-500 transition-colors">
                      {eng.name}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 mt-0.5">
                      {eng.desc}
                    </p>
                  </div>
                  <ExternalLink className="w-4 h-4 text-slate-400 group-hover:text-cyan-500 shrink-0" />
                </a>
              ))}
            </div>
          </div>

          {/* Objective Visual Cues */}
          {cues.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Visual Description Cues (For Responders &amp; Family)
              </h4>
              <div className="flex flex-wrap gap-1.5">
                {cues.map((cue, idx) => (
                  <span
                    key={idx}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200"
                  >
                    {cue}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* SafetyLink Active Alerts Match */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              SafetyLink Missing-Person &amp; Community Alerts ({matches.length})
            </h4>
            {matches.length === 0 ? (
              <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 text-xs text-slate-500 dark:text-slate-400">
                No active SafetyLink community or missing-person alerts matched these visual cues yet. Try the 1-tap reverse search engines above to scan the open web.
              </div>
            ) : (
              <div className="space-y-2">
                {matches.map((m: any) => (
                  <div
                    key={m.id}
                    className="p-3.5 rounded-2xl border border-amber-400/35 bg-amber-50/60 dark:bg-amber-950/20 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-slate-900 dark:text-white">{m.title}</span>
                      <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-amber-500/20 text-amber-700 dark:text-amber-300 font-bold">
                        {m.category}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{m.description}</p>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                      <span>Area: {m.areaName}</span>
                      {m.lat !== 0 && m.lng !== 0 && (
                        <a
                          href={`https://www.google.com/maps?q=${encodeURIComponent(`${m.lat},${m.lng}`)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-emerald-600 dark:text-emerald-400 font-semibold hover:underline inline-flex items-center gap-1"
                        >
                          <MapPin className="w-3 h-3" /> Open Map
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      );
    }

    // 2. AI Image Detection score card
    if (tool === 'ai-image-detection' && data && typeof data === 'object' && 'aiScore' in data) {
      const score = Number(data.aiScore) || 0;
      const tone =
        score >= 4
          ? 'border-red-300 dark:border-red-500/40 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
          : score >= 3
          ? 'border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
          : 'border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300';
      return (
        <div className="space-y-3">
          <div className={`p-4 rounded-xl border ${tone} space-y-1.5`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wide">AI Authenticity Score</span>
              <span className="text-lg font-extrabold tabular-nums">{score} / 5</span>
            </div>
            <p className="text-xs opacity-90">
              {score <= 2
                ? 'Likely an authentic real-world photograph.'
                : score === 3
                ? 'Uncertain — inspect metadata and source carefully.'
                : 'High likelihood of AI generation or heavy manipulation.'}
            </p>
            {data.explanation && <p className="text-sm pt-1 leading-relaxed">{String(data.explanation)}</p>}
          </div>
        </div>
      );
    }

    // 3. Username Search array (handles both array and { username, results: [] })
    const usernameRows =
      tool === 'username-search'
        ? Array.isArray(data)
          ? data
          : Array.isArray(data?.results)
          ? data.results
          : null
        : null;
    if (usernameRows) {
      const found = usernameRows.filter((r: any) => String(r?.status || '').toLowerCase() === 'exists');
      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
            <span className="font-semibold">
              Found on {found.length} of {usernameRows.length} public platforms
            </span>
          </div>
          {found.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">No public accounts matched this handle.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {found.map((item: any, i: number) => (
                <a
                  key={`${item.platform}-${i}`}
                  href={isSafeHttpUrl(item.url) ? item.url : undefined}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#071124] hover:border-emerald-500/60 transition-colors flex items-center justify-between gap-3 group"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold text-sm shrink-0">
                      {String(item.platform || '?').slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                        {String(item.platform || 'Platform')}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        Profile found
                      </div>
                    </div>
                  </div>
                  {isSafeHttpUrl(item.url) && (
                    <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 group-hover:translate-x-0.5 transition-transform inline-flex items-center gap-1 shrink-0">
                      Open <ExternalLink className="w-3.5 h-3.5" />
                    </span>
                  )}
                </a>
              ))}
            </div>
          )}
        </div>
      );
    }

    // 4. Profile Analyzer
    if (tool === 'profile-analyzer' && data && Array.isArray(data.sites)) {
      const found = data.sites.filter((s: any) => String(s?.status || '').toLowerCase() === 'found');
      return (
        <div className="space-y-3">
          <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
            {data.summary?.profiles_found ?? found.length} public profiles found across{' '}
            {data.summary?.total_sites_checked ?? data.sites.length} platforms
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-80 overflow-y-auto pr-1">
            {found.map((s: any, idx: number) => (
              <div
                key={`${s.id || s.site_name}-${idx}`}
                className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#071124] flex items-center justify-between gap-2"
              >
                <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                  {String(s.site_name || s.id || 'Site')}
                </span>
                {isSafeHttpUrl(s.site_url_user) && (
                  <a
                    href={s.site_url_user}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 shrink-0"
                  >
                    View <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            ))}
          </div>
        </div>
      );
    }

    // 5. Reverse Email
    if (tool === 'reverse-email' && data && Array.isArray(data.results)) {
      const active = data.results.filter((r: any) => r?.exists);
      return (
        <div className="space-y-3">
          <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
            {data.accounts_found ?? active.length} registered platforms found ({data.services_checked ?? data.results.length}{' '}
            checked)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {active.map((r: any, idx: number) => (
              <div
                key={`${r.service}-${idx}`}
                className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#071124] space-y-0.5"
              >
                <div className="text-sm font-semibold text-slate-900 dark:text-white">{String(r.service)}</div>
                {r.emailrecovery && (
                  <div className="text-xs text-slate-500 dark:text-slate-400">Recovery: {String(r.emailrecovery)}</div>
                )}
                {r.phoneNumber && (
                  <div className="text-xs text-slate-500 dark:text-slate-400">Phone hint: {String(r.phoneNumber)}</div>
                )}
              </div>
            ))}
          </div>
        </div>
      );
    }

    // 6. Password Breach
    if (tool === 'password-breach' && data && typeof data === 'object' && 'isPwned' in data) {
      const exposed = Boolean(data.isPwned);
      return (
        <div
          className={`p-4 rounded-xl border flex items-start gap-3 ${
            exposed
              ? 'border-red-300 dark:border-red-500/40 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-200'
              : 'border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
          }`}
        >
          {exposed ? <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" /> : <ShieldCheck className="w-5 h-5 shrink-0 mt-0.5" />}
          <div className="space-y-1">
            <div className="text-sm font-bold">
              {exposed
                ? `Exposed in public breaches (${Number(data.pwnCount || 0).toLocaleString()} times)`
                : 'Not found in known public password breaches'}
            </div>
            <p className="text-xs opacity-90">
              {exposed
                ? 'Stop using this password immediately and switch to a unique passphrase.'
                : 'No match found in public breach dumps.'}
            </p>
          </div>
        </div>
      );
    }

    // 7. Email Breach / Email Validator
    if ((tool === 'email-breach' || tool === 'email-validator') && (Array.isArray(data) || Array.isArray(data?.breaches))) {
      const breaches = Array.isArray(data) ? data : data.breaches;
      return (
        <div className="space-y-3">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            {breaches.length > 0
              ? `Found in ${breaches.length} public data breach${breaches.length === 1 ? '' : 'es'}`
              : 'No public data breaches found for this email address.'}
          </div>
          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {breaches.map((b: any, idx: number) => (
              <div
                key={`${b.Name || idx}`}
                className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#071124] space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-bold text-slate-900 dark:text-white">{String(b.Title || b.Name)}</span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {b.BreachDate ? `Breach: ${b.BreachDate}` : ''}
                    {b.PwnCount ? ` · ${Number(b.PwnCount).toLocaleString()} records` : ''}
                  </span>
                </div>
                {Array.isArray(b.DataClasses) && b.DataClasses.length > 0 && (
                  <div className="text-xs text-amber-700 dark:text-amber-300">
                    Exposed: {b.DataClasses.join(', ')}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      );
    }

    // 8. VIN Lookup
    if (tool === 'vin-lookup' && data && typeof data === 'object' && data.vehicle) {
      const v = data.vehicle;
      const recalls = Array.isArray(data.recalls) ? data.recalls : [];
      return (
        <div className="space-y-3">
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#071124] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-base font-bold text-slate-900 dark:text-white">
                {[v.modelYear, v.make, v.model].filter(Boolean).join(' ') || data.vin}
              </div>
              <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                {data.checksumValid ? 'Checksum Valid' : 'Checksum Warning'}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              {Object.entries(v)
                .filter(([, val]) => val !== null && val !== undefined && String(val).trim() !== '')
                .map(([k, val]) => (
                  <div key={k} className="p-2 rounded-lg bg-white dark:bg-[#0d1b34] border border-slate-200/70 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 capitalize">{k}</div>
                    <div className="font-semibold text-slate-900 dark:text-white break-words">{formatScalar(val)}</div>
                  </div>
                ))}
            </div>
          </div>
          {recalls.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-bold text-amber-700 dark:text-amber-300">
                Safety Recalls ({recalls.length})
              </div>
              {recalls.map((rec: any, idx: number) => (
                <div
                  key={`${rec.campaignNumber || idx}`}
                  className="p-3 rounded-xl border border-amber-300/60 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-950/20 space-y-1 text-xs"
                >
                  <div className="font-bold text-slate-900 dark:text-white">
                    {rec.campaignNumber} · {rec.component}
                  </div>
                  {rec.summary && <p className="text-slate-700 dark:text-slate-300">{String(rec.summary)}</p>}
                  {rec.remedy && (
                    <p className="text-emerald-700 dark:text-emerald-300">Remedy: {String(rec.remedy)}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }

    // 9. QR Code Decoder / URL Unshortener
    if (tool === 'qr-code-decoder' && data?.url) {
      return (
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#071124] space-y-2">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Decoded Destination</div>
          <div className="text-sm font-mono break-all text-slate-900 dark:text-white">{String(data.url)}</div>
          <div className="flex items-center gap-2 pt-1 flex-wrap">
            <button
              type="button"
              onClick={() => handleCopy(String(data.url), 'qr-url')}
              className="min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
            >
              <Copy className="w-3.5 h-3.5" />
              {copiedKey === 'qr-url' ? 'Copied' : 'Copy Link'}
            </button>
            {isSafeHttpUrl(data.url) && (
              <a
                href={data.url}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white inline-flex items-center gap-1.5"
              >
                Open Link <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </div>
      );
    }

    if (tool === 'url-unshortener' && data?.finalUrl) {
      const safeScore = String(data?.safety?.score || 'unknown');
      return (
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#071124] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Final Destination</span>
            <span
              className={`text-xs font-bold uppercase ${
                safeScore === 'safe' ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              Safety: {safeScore}
            </span>
          </div>
          <div className="text-sm font-mono break-all text-slate-900 dark:text-white">{String(data.finalUrl)}</div>
          {data.pageTitle && (
            <div className="text-xs text-slate-600 dark:text-slate-300">Page title: {String(data.pageTitle)}</div>
          )}
          {Array.isArray(data.redirectChain) && data.redirectChain.length > 0 && (
            <div className="space-y-1 pt-1">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Redirect Hops ({data.redirectChain.length})
              </div>
              {data.redirectChain.map((hop: any, idx: number) => (
                <div key={idx} className="text-xs font-mono text-slate-600 dark:text-slate-300 break-all">
                  {idx + 1}. [{hop.statusCode}] {hop.url}
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }

    // 10. Steganography encode / File encryptor base64 download
    if (tool === 'steganography-encode' && typeof data?.image === 'string') {
      const dataUri = data.image.startsWith('data:') ? data.image : `data:image/png;base64,${data.image}`;
      return (
        <div className="p-4 rounded-xl border border-emerald-300/60 dark:border-emerald-500/30 bg-emerald-50/60 dark:bg-emerald-950/20 space-y-3">
          <div className="text-sm font-bold text-slate-900 dark:text-white">Hidden note embedded successfully</div>
          <a
            href={dataUri}
            download="protected-image.png"
            className="min-h-[40px] px-4 py-2 text-xs font-bold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1.5"
          >
            <Download className="w-4 h-4" />
            Download Image
          </a>
        </div>
      );
    }

    if (tool === 'steganography-decode' && typeof data?.message === 'string') {
      return (
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#071124] space-y-2">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Extracted Hidden Note</div>
          <p className="text-sm text-slate-900 dark:text-white whitespace-pre-wrap break-words">{data.message}</p>
        </div>
      );
    }

    if (tool === 'file-encryptor' && (typeof data?.raw === 'string' || typeof data === 'string')) {
      const rawOut = typeof data === 'string' ? data : data.raw;
      return (
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#071124] space-y-2">
          <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">File processed successfully</div>
          <button
            type="button"
            onClick={() => handleCopy(rawOut, 'enc-out')}
            className="min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 inline-flex items-center gap-1.5"
          >
            <Copy className="w-3.5 h-3.5" />
            {copiedKey === 'enc-out' ? 'Copied Base64 Output' : 'Copy Processed Output'}
          </button>
        </div>
      );
    }

    // 11. Generic structured summary + Map CTA if coordinates detected
    const entries =
      data && typeof data === 'object' && !Array.isArray(data)
        ? Object.entries(data).filter(([, v]) => v !== null && v !== undefined && v !== '')
        : [];

    return (
      <div className="space-y-3">
        {mapLink && gpsCoords && (
          <div className="p-4 rounded-xl border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-xs font-bold text-emerald-800 dark:text-emerald-300">
                Estimated Coordinates Detected
              </div>
              <div className="text-sm font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                {gpsCoords.lat.toFixed(5)}, {gpsCoords.lng.toFixed(5)}
              </div>
            </div>
            <a
              href={mapLink}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[40px] px-3.5 py-2 text-xs font-bold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1.5"
            >
              <MapPin className="w-3.5 h-3.5" />
              Open on Map
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        )}

        {entries.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-96 overflow-y-auto pr-1">
            {entries.slice(0, 40).map(([k, v]) => {
              const display = formatScalar(v);
              return (
                <div
                  key={k}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#071124] space-y-0.5"
                >
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 break-all">{k}</div>
                  {isSafeHttpUrl(v) ? (
                    <a
                      href={v}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline break-all inline-flex items-center gap-1"
                    >
                      {v} <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  ) : (
                    <div className="text-xs text-slate-900 dark:text-slate-100 break-words whitespace-pre-wrap">
                      {display.length > 320 ? `${display.slice(0, 320)}…` : display}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <pre className="p-3 rounded-xl bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto max-h-80">
            {JSON.stringify(data, null, 2)}
          </pre>
        )}
      </div>
    );
  };

  const smartPreview = smartInput.trim() ? detectSmartQuery(smartInput) : null;
  const activeExample = QUICK_EXAMPLES[activeTool.id];

  return (
    <section
      aria-label="SafetyCheck Reunification and Verification Hub"
      className="space-y-6 text-left"
    >
      {viewMode === 'HOME' ? (
        <>
          {/* Visual Hero + Universal Smart Check Bar */}
          <div className="relative overflow-hidden rounded-3xl border border-slate-200 dark:border-slate-800 bg-gradient-to-br from-slate-900 via-[#0b1e3b] to-[#082f2e] text-white p-5 sm:p-7">
            <div className="max-w-2xl space-y-4">
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-emerald-300">
                  SafetyCheck &middot; Fast Everyday Verification
                </p>
                <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-tight text-balance">
                  What would you like to check right now?
                </h2>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Type a handle, email, suspicious link, or car VIN below — or tap any visual card to scan a photo or CCTV frame.
                </p>
              </div>

              <form onSubmit={handleSmartSearchSubmit} className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={smartInput}
                    onChange={(e) => setSmartInput(e.target.value)}
                    placeholder="Enter username, email, link, car VIN, or IP..."
                    autoComplete="off"
                    className="w-full min-h-[50px] pl-11 pr-4 py-3 text-sm rounded-2xl bg-white text-slate-900 placeholder:text-slate-400 border border-white/20 focus:outline-none focus:ring-2 focus:ring-emerald-400"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!smartInput.trim() || loading}
                  className="min-h-[50px] px-6 py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 active:scale-[0.98] disabled:opacity-50 text-slate-950 font-bold text-sm transition-all inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
                  {smartPreview ? `Check ${smartPreview.label}` : 'Check Now'}
                </button>
              </form>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
                <span>Private &amp; encrypted</span>
                <span aria-hidden="true">&middot;</span>
                <span>Works with photos, handles, links &amp; vehicles</span>
                <button
                  type="button"
                  onClick={() => {
                    const photoTool = TOOLS.find((t) => t.id === 'image-location');
                    if (photoTool) selectTool(photoTool);
                  }}
                  className="text-emerald-300 hover:text-emerald-200 font-semibold underline underline-offset-4 cursor-pointer"
                >
                  Or scan a photo
                </button>
              </div>
            </div>
          </div>

          {serviceConfigured === false && (
            <div className="p-4 rounded-2xl border border-amber-400/50 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                SafetyCheck Engine is awaiting server activation. Add{' '}
                <code className="font-mono font-bold">SAFETYLINK_VERIFY_API_KEY</code> to your server secrets to enable live checks.
              </span>
            </div>
          )}

          {/* 6 Big Visual Action Tiles */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Popular Safety Checks
              </h3>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Tap any card to start
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {FEATURED_CARDS.map((card) => {
                const targetTool = TOOLS.find((t) => t.id === card.toolId);
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => targetTool && selectTool(targetTool)}
                    className={`group relative text-left p-5 rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1b34] bg-gradient-to-br ${card.gradient} hover:border-emerald-500/50 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200 flex flex-col justify-between min-h-[164px] cursor-pointer`}
                  >
                    <div className="space-y-3.5">
                      <div className={`w-12 h-12 rounded-2xl ${card.iconBg} shadow-lg flex items-center justify-center`}>
                        {card.icon}
                      </div>
                      <div className="space-y-1">
                        <div className="text-base font-bold text-slate-900 dark:text-white leading-snug">
                          {card.title}
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                          {card.subtitle}
                        </p>
                      </div>
                    </div>
                    <div className="pt-4 flex items-center justify-between text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      <span>{card.actionHint}</span>
                      <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Expandable All 38 Tools Explorer (tucked cleanly so home stays light & visual) */}
          <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1b34] overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAllDrawer((v) => !v)}
              className="w-full min-h-[56px] px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
                  <SlidersHorizontal className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    More SafetyCheck Tools ({TOOLS.length})
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    Telegram lookup, EXIF GPS, QR scanner, aircraft, vessels, crypto &amp; privacy
                  </div>
                </div>
              </div>
              {showAllDrawer ? (
                <ChevronUp className="w-5 h-5 text-slate-400 shrink-0" />
              ) : (
                <ChevronDown className="w-5 h-5 text-slate-400 shrink-0" />
              )}
            </button>

            {showAllDrawer && (
              <div className="px-5 pb-5 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-4">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#071124] overflow-x-auto">
                    {CATEGORIES.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => {
                          setCategory(cat.id);
                          setToolFilterQuery('');
                        }}
                        className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                          category === cat.id && !toolFilterQuery
                            ? 'bg-white dark:bg-[#0d1b34] text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {cat.icon}
                        {cat.label}
                      </button>
                    ))}
                  </div>
                  <div className="relative sm:w-56">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={toolFilterQuery}
                      onChange={(e) => setToolFilterQuery(e.target.value)}
                      placeholder="Filter all tools..."
                      className="w-full min-h-[40px] pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#071124] text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {filteredAllTools.map((tool) => (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => selectTool(tool)}
                      className="text-left p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-[#071124] hover:border-emerald-500/50 transition-colors space-y-1 cursor-pointer"
                    >
                      <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center justify-between gap-2">
                        <span className="truncate">{tool.name}</span>
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                        {tool.shortDesc}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </>
      ) : (
        /* Focused, Visual Single-Tool Check Sheet */
        <div className="space-y-5">
          {/* Top Navigation Bar + Related Tool Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                setViewMode('HOME');
                setError(null);
              }}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1b34] text-xs font-bold text-slate-800 dark:text-slate-100 hover:border-emerald-500/50 transition-colors inline-flex items-center gap-2 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              All SafetyCheck Tools
            </button>

            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0d1b34] border border-slate-200 dark:border-slate-800 overflow-x-auto max-w-full">
              {categoryTools.slice(0, 4).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => selectTool(t)}
                  className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    t.id === activeTool.id
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {t.name.split('(')[0].trim()}
                </button>
              ))}
            </div>
          </div>

          {/* Active Check Card */}
          <form
            onSubmit={handleRunTool}
            className="p-5 sm:p-7 rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1b34] space-y-5"
          >
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-2xl bg-emerald-600 text-white shadow-lg shadow-emerald-600/20 flex items-center justify-center shrink-0">
                {activeTool.id === 'face-reverse-search' ? (
                  <ScanFace className="w-6 h-6" />
                ) : activeTool.id === 'qr-code-decoder' ? (
                  <QrCode className="w-6 h-6" />
                ) : activeTool.id === 'url-unshortener' ? (
                  <Link2 className="w-6 h-6" />
                ) : activeTool.category === 'vehicle' ? (
                  <Car className="w-6 h-6" />
                ) : activeTool.category === 'people' ? (
                  <UserSearch className="w-6 h-6" />
                ) : activeTool.mode === 'upload' ? (
                  <Camera className="w-6 h-6" />
                ) : (
                  <Shield className="w-6 h-6" />
                )}
              </div>
              <div className="space-y-1 min-w-0">
                <h3 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white leading-snug">
                  {activeTool.name}
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {activeTool.shortDesc}
                </p>
                {activeTool.rateNote && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">{activeTool.rateNote}</p>
                )}
              </div>
            </div>

            {activeTool.mode === 'upload' && (
              <div className="space-y-4">
                <label className="block cursor-pointer">
                  <div className="min-h-[156px] p-5 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 dark:hover:border-emerald-500 bg-slate-50 dark:bg-[#071124] transition-colors flex flex-col items-center justify-center text-center gap-3">
                    {filePreviewUrl && activeTool.id !== 'face-reverse-search' ? (
                      <img
                        src={filePreviewUrl}
                        alt="Selected upload preview"
                        className="w-28 h-28 rounded-2xl object-cover border border-slate-300 dark:border-slate-700 shadow-md"
                      />
                    ) : (
                      <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                        {activeTool.id === 'face-reverse-search' ? <ScanFace className="w-7 h-7" /> : <Upload className="w-7 h-7" />}
                      </div>
                    )}
                    <div className="space-y-1">
                      <div className="text-sm font-bold text-slate-900 dark:text-white">
                        {selectedFile ? selectedFile.name : activeTool.id === 'face-reverse-search' ? 'Tap to choose a face photo or CCTV snapshot' : 'Tap to choose a photo or file'}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {selectedFile
                          ? `${(selectedFile.size / 1024).toFixed(1)} KB · Tap here to pick another photo`
                          : activeTool.uploadLabel || `Max ${activeTool.maxMb || 10}MB`}
                      </div>
                    </div>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={activeTool.accept}
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>

                {/* Interactive Smart Face Cropper when Reverse Face Search has a loaded photo */}
                {activeTool.id === 'face-reverse-search' && filePreviewUrl && (
                  <div className="p-4 rounded-2xl border border-cyan-500/35 bg-slate-950/90 text-white space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-bold text-cyan-300">
                        <Crop className="w-4 h-4" />
                        Smart Face Crop Frame
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setCropZoom(1.35);
                          setCropOffsetX(0);
                          setCropOffsetY(-8);
                        }}
                        className="text-[11px] font-semibold text-slate-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" /> Center Face
                      </button>
                    </div>

                    <div className="flex flex-col sm:flex-row items-center gap-5">
                      {/* Live Square Crop Preview */}
                      <div className="relative w-52 h-52 rounded-2xl overflow-hidden border-2 border-cyan-400/70 bg-slate-900 shadow-[0_0_24px_rgba(6,182,212,0.2)] shrink-0">
                        <img
                          src={filePreviewUrl}
                          alt="Face crop focus preview"
                          className="w-full h-full object-cover select-none pointer-events-none"
                          style={{
                            transform: `translate(${cropOffsetX}%, ${cropOffsetY}%) scale(${cropZoom})`,
                            transformOrigin: 'center center',
                          }}
                        />
                        {/* Subtle oval face alignment guide */}
                        <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                          <div className="w-28 h-36 rounded-full border border-dashed border-cyan-300/60" />
                        </div>
                      </div>

                      {/* Precision Sliders */}
                      <div className="w-full flex-1 space-y-3 text-left">
                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px] font-mono text-slate-300">
                            <span>Zoom</span>
                            <span>{cropZoom.toFixed(2)}x</span>
                          </div>
                          <input
                            type="range"
                            min={1}
                            max={3}
                            step={0.05}
                            value={cropZoom}
                            onChange={(e) => setCropZoom(Number(e.target.value))}
                            className="w-full accent-cyan-400 cursor-pointer"
                          />
                        </div>
                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px] font-mono text-slate-300">
                            <span>Horizontal Position</span>
                            <span>{cropOffsetX > 0 ? `+${cropOffsetX}%` : `${cropOffsetX}%`}</span>
                          </div>
                          <input
                            type="range"
                            min={-45}
                            max={45}
                            step={1}
                            value={cropOffsetX}
                            onChange={(e) => setCropOffsetX(Number(e.target.value))}
                            className="w-full accent-cyan-400 cursor-pointer"
                          />
                        </div>
                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px] font-mono text-slate-300">
                            <span>Vertical Position</span>
                            <span>{cropOffsetY > 0 ? `+${cropOffsetY}%` : `${cropOffsetY}%`}</span>
                          </div>
                          <input
                            type="range"
                            min={-45}
                            max={45}
                            step={1}
                            value={cropOffsetY}
                            onChange={(e) => setCropOffsetY(Number(e.target.value))}
                            className="w-full accent-cyan-400 cursor-pointer"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {activeTool.fields.map((field) => (
              <div key={field.name} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                    {field.label}
                  </label>
                  {activeExample && activeTool.fields[0]?.name === field.name && (
                    <button
                      type="button"
                      onClick={() => setFormValues((prev) => ({ ...prev, ...activeExample.values }))}
                      className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      {activeExample.label}
                    </button>
                  )}
                </div>
                {field.type === 'select' && field.options ? (
                  <select
                    value={formValues[field.name] ?? field.options[0]?.value ?? ''}
                    onChange={(e) => setFormValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
                    className="w-full min-h-[50px] px-4 py-2.5 text-sm rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#071124] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {field.options.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                ) : field.type === 'textarea' ? (
                  <textarea
                    rows={3}
                    required={field.required}
                    value={formValues[field.name] ?? ''}
                    onChange={(e) => setFormValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
                    placeholder={field.placeholder}
                    className="w-full px-4 py-3 text-sm rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#071124] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                ) : (
                  <input
                    type={field.type || 'text'}
                    required={field.required}
                    value={formValues[field.name] ?? ''}
                    onChange={(e) => setFormValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
                    placeholder={field.placeholder}
                    autoComplete="off"
                    className="w-full min-h-[50px] px-4 py-3 text-sm rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#071124] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                )}
              </div>
            ))}

            {error && (
              <div className="p-4 rounded-2xl border border-red-300 dark:border-red-500/40 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300 flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[52px] px-6 py-3 text-sm font-bold rounded-2xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] text-white transition-all inline-flex items-center justify-center gap-2 disabled:opacity-60 shadow-lg shadow-emerald-600/20 cursor-pointer"
            >
              {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Search className="w-5 h-5" />}
              {loading ? 'Running SafetyCheck...' : activeTool.mode === 'upload' ? 'Scan & Check Now' : 'Run SafetyCheck'}
            </button>
          </form>

          {/* Visual Results Card */}
          {result && (
            <div className="p-5 sm:p-6 rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1b34] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
                  <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                  SafetyCheck Result
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopy(JSON.stringify(result.data, null, 2), 'raw-json')}
                    className="min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copiedKey === 'raw-json' ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowRawJson((v) => !v)}
                    className="min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {showRawJson ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    {showRawJson ? 'Hide Raw' : 'Details'}
                  </button>
                </div>
              </div>

              {renderStructuredResult()}

              {showRawJson && (
                <pre className="p-4 rounded-2xl bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto max-h-96">
                  {JSON.stringify(result.data, null, 2)}
                </pre>
              )}
            </div>
          )}

          {/* Quiet Privacy Note */}
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 px-1">
            <Lock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>Checks run securely via SafetyLink servers for personal safety and family reunification.</span>
          </div>
        </div>
      )}
    </section>
  );
};
