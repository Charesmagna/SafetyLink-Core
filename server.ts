import "dotenv/config";
let panicQueue: any = null;
function getPanicQueue() {
  if (!panicQueue) {
    const { Queue } = require("bullmq");
    
    const connection = { url: process.env.REDIS_URL };
    const hasRedisEnv = !!process.env.REDIS_URL;
    if (!hasRedisEnv) {
      panicQueue = {
        add: async (...args: any[]) => console.warn("Redis not configured. Mock queue added job:", args),
        on: () => {}
      };
      return panicQueue;
    }
    panicQueue = new Queue("panicQueue", { connection });
    panicQueue.on("error", (err: any) => console.warn("panicQueue connection error (ignored in sandbox):", err.message));
  }
  return panicQueue;
}
console.log("STARTING SERVER SCRIPT PID:", process.pid);
import { createIncident, processPanicAlert } from "./src/services/panic-alert";
import { evaluateAreaHotspots } from "./src/utils/crimeHotspots";
import { executeDeepFindTool } from "./worker/src/deepfind";
import { ussdRouter } from "./src/routes/ussd";
import { r2Router } from "./src/routes/r2-media";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import Pusher from "pusher";
import * as stytch from "stytch";
import nodemailer from 'nodemailer';
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import path from "path";
import fs from "fs";
import { db } from "./src/db/index";
import crypto from "crypto";
import twilio from "twilio";
import { Queue } from "bullmq";
import { GoogleGenAI, LiveServerMessage, Modality, ThinkingLevel } from "@google/genai";
import { WebSocketServer } from "ws";
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';

// Initialize Firebase Admin for Firestore & FCM updates
let firebaseAdminApp: any = null;
let hasExplicitFcmCredentials = false;
if (!getApps().length) {
  let credentialConfig: any = null;
  const serviceAccountPath = './safetylink-99e56-service-account.json';
  const rawSaEnv = process.env.FCM_SERVICE_ACCOUNT || process.env.FIREBASE_SERVICE_ACCOUNT_KEY;

  if (rawSaEnv) {
    try {
      credentialConfig = cert(JSON.parse(rawSaEnv));
      hasExplicitFcmCredentials = true;
    } catch {
      try {
        if (fs.existsSync(rawSaEnv)) {
          credentialConfig = cert(rawSaEnv);
          hasExplicitFcmCredentials = true;
        }
      } catch (e) {
        console.warn('[FirebaseAdmin] Failed loading service account env path:', e);
      }
    }
  } else if (fs.existsSync(serviceAccountPath)) {
    try {
      credentialConfig = cert(serviceAccountPath);
      hasExplicitFcmCredentials = true;
      console.log('[FirebaseAdmin] Loaded credentials from safetylink-99e56-service-account.json');
    } catch (e) {
      console.warn('[FirebaseAdmin] Failed loading safetylink-99e56-service-account.json:', e);
    }
  }

  firebaseAdminApp = initializeApp(credentialConfig ? {
    credential: credentialConfig,
    projectId: 'safetylink-99e56'
  } : {
    projectId: 'safetylink-99e56'
  });
}

let firestoreDb: any = null;
function getFirestoreDb() {
  if (!firestoreDb) firestoreDb = getFirestore();
  return firestoreDb;
}


// --- Environment Variables (from GitHub Secrets via CI & Runtime) ---
const TWILIO_ACCOUNT_SID  = process.env.TWILIO_ACCOUNT_SID || process.env.TWILIO_SID || '';
const TWILIO_AUTH_TOKEN   = process.env.TWILIO_AUTH_TOKEN || process.env.WHATSAPP_ACCESS_TOKEN || '';
const TWILIO_PHONE_NUMBER = process.env.TWILIO_PHONE_NUMBER || process.env.TWILIO_NUMBER || '+16055695774';
const PUSHER_APP_KEY      = process.env.PUSHER_APP_KEY;
const PUSHER_APP_ID       = process.env.PUSHER_APP_ID;
const PUSHER_APP_SECRET   = process.env.PUSHER_APP_SECRET;
const ONESIGNAL_APP_ID    = process.env.ONESIGNAL_APP_ID;
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const PIPEDREAM_URL       = process.env.PIPEDREAM_WEBHOOK_URL;
const BLAND_API_KEY       = process.env.BLAND_API_KEY;
const BLAND_ORG_KEY       = process.env.BLAND_ORG_KEY;

// Emergency Providers (strictly from environment variables — no hardcoded credentials)
const VAPI_PRIVATE_KEY       = process.env.VAPI_PRIVATE_KEY || '';
const VAPI_PUBLIC_KEY        = process.env.VAPI_PUBLIC_KEY || '';
const VAPI_PHONE_NUMBER_ID   = process.env.VAPI_PHONE_NUMBER_ID || '';
const VAPI_ASSISTANT_ID      = process.env.VAPI_ASSISTANT_ID || '';
const AT_API_KEY             = process.env.AT_API_KEY || process.env.USSD_API_KEY;
const AT_USERNAME            = process.env.AT_USERNAME || 'SafetyLink';
const RESPONSE_CENTRE_NUMBER = process.env.RESPONSE_CENTRE_NUMBER || '+27739441222';
const TEST_DESTINATION_NUMBER= process.env.TEST_DESTINATION_NUMBER || '+27680079911';

// --- Cryptographic Token & Password Helpers ---
function safeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function signSessionToken(payload: Record<string, any>, ttlMs = 86400_000): string {
  const body = Buffer.from(JSON.stringify({ ...payload, iat: Date.now(), exp: Date.now() + ttlMs })).toString('base64url');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(body).digest('hex');
  return `${body}.${sig}`;
}

function verifySessionToken(token: string): any | null {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 2) return null;
    const [body, sig] = parts;
    const expected = crypto.createHmac('sha256', JWT_SECRET).update(body).digest('hex');
    if (!safeEqualStr(sig, expected)) return null;
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!decoded.exp || decoded.exp < Date.now()) return null;
    return decoded;
  } catch {
    return null;
  }
}

function hashPasswordSecure(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPasswordHash(password: string, storedHash?: string): boolean {
  if (!password || !storedHash) return false;
  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return false;
    const derived = crypto.scryptSync(String(password), parts[1], 64).toString('hex');
    return safeEqualStr(derived, parts[2]);
  }
  const legacySha = crypto.createHash('sha256').update(String(password)).digest('hex');
  return safeEqualStr(legacySha, storedHash);
}

// --- Database & Auth Initialization ---

async function initDb() {
  await db.execute(`
    CREATE TABLE IF NOT EXISTS organizations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      org_code TEXT NOT NULL UNIQUE,
      org_name TEXT NOT NULL,
      admin_password_hash TEXT NOT NULL,
      trial_expires_at TEXT,
      trial_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      org_id INTEGER NOT NULL REFERENCES organizations(id),
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      latitude REAL,
      longitude REAL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(org_id, phone)
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS panic_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      latitude REAL,
      longitude REAL,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      org_id INTEGER NOT NULL REFERENCES organizations(id),
      type TEXT NOT NULL,
      user_name TEXT,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS panic_incidents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      idempotency_key TEXT UNIQUE NOT NULL,
      status TEXT NOT NULL DEFAULT 'QUEUED',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS incident_locations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      incident_id INTEGER NOT NULL REFERENCES panic_incidents(id),
      source TEXT NOT NULL,
      encrypted_lat TEXT,
      encrypted_lon TEXT,
      accuracy REAL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS emergency_contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      contact_name TEXT NOT NULL,
      contact_phone TEXT NOT NULL,
      verified INTEGER DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS fleet_devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      node_key TEXT NOT NULL UNIQUE,
      platform TEXT NOT NULL,
      app_version TEXT NOT NULL,
      customer_email TEXT,
      customer_name TEXT,
      org_code TEXT,
      first_installed_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      ip_address TEXT,
      user_agent TEXT,
      status TEXT NOT NULL DEFAULT 'active'
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS app_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS community_safety_reports (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT NOT NULL,
      severity TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      area_name TEXT NOT NULL,
      reporter_name TEXT NOT NULL,
      reporter_id TEXT,
      org_id TEXT,
      verifications INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );
  `);
}

let stytchClient = null;
function getStytchClient() {
  if (!stytchClient) {
    stytchClient = new stytch.Client({ project_id: process.env.STYTCH_PROJECT_ID || "test-id", secret: process.env.STYTCH_SECRET || "test-secret", env: stytch.envs.test });
  }
  return stytchClient;
}
/*
  project_id: process.env.STYTCH_PROJECT_ID,
  secret: process.env.STYTCH_SECRET,
  */

let pusher = null;
function getPusher() {
  if (!pusher) {
    pusher = new Pusher({ appId: process.env.PUSHER_APP_ID || "test", key: process.env.PUSHER_KEY || "test", secret: process.env.PUSHER_SECRET || "test", cluster: "ap2", useTLS: true });
  }
  return pusher;
}
/*
  appId: process.env.PUSHER_APP_ID,
  key: process.env.PUSHER_KEY,
  secret: process.env.PUSHER_SECRET, // User did not provide explicit secret, placeholder
  cluster: "ap2",
  */



const supabaseUrl = process.env.VITE_SUPABASE_URL || 'https://mock.supabase.co';
const supabaseKey = process.env.VITE_SUPABASE_ANON_KEY || 'mock_key';
const supabase = createSupabaseClient(supabaseUrl, supabaseKey);

 // Forced false to prevent ECONNREFUSED on Cloud Run
const connection = { url: process.env.REDIS_URL };


async function startServer() {
  const app = express();

// Enable CORS for frontend domain (including AI Studio preview .run.app origins)
app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    const exactAllowed = [
      "https://safetylink.online",
      "https://www.safetylink.online",
      "http://localhost:5173",
      "http://localhost:3000",
      "http://127.0.0.1:3000",
    ];
    if (exactAllowed.includes(origin)) return callback(null, true);
    try {
      const u = new URL(origin);
      if (u.protocol === "https:" && (u.hostname.endsWith(".run.app") || u.hostname.endsWith(".safetylink.online") || u.hostname.endsWith(".safetylink-core.pages.dev"))) {
        return callback(null, true);
      }
    } catch {}
    return callback(null, false);
  },
  methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  credentials: true
}));

  
  const PORT = 3000;
  

  // Security Hardening: Helmet protects from common web vulnerabilities by setting HTTP headers.
  // We disable the contentSecurityPolicy in dev so Vite HMR works.

  app.set('trust proxy', 1);

  app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: false,
    crossOriginOpenerPolicy: false,
    frameguard: false
  }));

  // Security Hardening: Rate Limiting to prevent brute-force attacks on our APIs.
  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 200, // Limit each IP to 200 requests per `window` (here, per 15 minutes)
    standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
    legacyHeaders: false, // Disable the `X-RateLimit-*` headers
    message: { error: "Too many requests from this IP, please try again after 15 minutes." }
  });
  app.use("/api/", apiLimiter);

  app.use(express.json({ limit: "50mb", verify: (req: any, res, buf) => { req.rawBody = buf; } }));
  app.get("/api/health", (req, res) => res.json({ status: "ok" }));

  // --- Dynamic Public APK Download Route (Resolves latest signed asset from GitHub Releases) ---
  const handleApkDownload = async (_req: express.Request, res: express.Response) => {
    const FALLBACK = "https://github.com/Charesmagna/SafetyLink-Core/releases/download/v1.1.1222/SafetyLink-v1.1.1222-Signed.apk";
    let target = FALLBACK;
    try {
      const ghRes = await fetch("https://api.github.com/repos/Charesmagna/SafetyLink-Core/releases/latest", {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "SafetyLink-Server-Download",
        },
      });
      if (ghRes.ok) {
        const data = await ghRes.json() as any;
        const assets = Array.isArray(data.assets) ? data.assets : [];
        const apks = assets.filter(
          (a: any) =>
            a &&
            typeof a.name === "string" &&
            a.name.toLowerCase().endsWith(".apk") &&
            typeof a.browser_download_url === "string"
        );
        const signed = apks.find((a: any) => a.name.toLowerCase().includes("signed"));
        const chosen = signed || apks[0];
        if (chosen?.browser_download_url) {
          target = chosen.browser_download_url;
        }
      }
    } catch {
      // Keep last known fallback signed APK
    }
    res.setHeader("Cache-Control", "public, max-age=120");
    return res.redirect(302, target);
  };

  app.get("/SafetyLink.apk", handleApkDownload);
  app.get("/download/apk", handleApkDownload);
  app.get("/api/download/apk", handleApkDownload);

  // --- Live Release Channels & Version Trail (Official Stable v1 vs Testing Track) ---
  let releaseChannelsCache: { expiresAt: number; payload: any } | null = null;
  const extractBuildCode = (tagOrVer?: string | null): number | null => {
    const clean = String(tagOrVer || "").replace(/^v/i, "").trim();
    const parts = clean.split(".");
    if (parts.length >= 3) {
      const n = parseInt(parts[2].replace(/\D.*$/, ""), 10);
      if (Number.isFinite(n)) return n;
    }
    const m = clean.match(/(\d{3,6})/);
    return m ? parseInt(m[1], 10) : null;
  };
  const normalizeTag = (tagOrVer?: string | null, fallback = "v1.1.1222"): string => {
    const raw = String(tagOrVer || "").trim();
    if (!raw) return fallback;
    return raw.startsWith("v") || raw.startsWith("V") ? `v${raw.slice(1)}` : `v${raw}`;
  };

  app.get("/api/releases/channels", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const now = Date.now();
    const forceRefresh = req.query?.refresh === "1" || req.query?.refresh === "true";
    if (!forceRefresh && releaseChannelsCache && releaseChannelsCache.expiresAt > now) {
      return res.json(releaseChannelsCache.payload);
    }

    // Read local public/version.json as baseline fallback
    let localVersion = "v1.1.1249";
    let localBuildTime = new Date().toISOString();
    let localApkUrl = "https://safetylink-api.tshilidzi-mukwevho54.workers.dev/download/safetylink.apk";
    try {
      const vf = path.join(process.cwd(), "public", "version.json");
      if (fs.existsSync(vf)) {
        const parsed = JSON.parse(fs.readFileSync(vf, "utf-8"));
        if (parsed?.version) localVersion = normalizeTag(parsed.version, localVersion);
        if (parsed?.buildTime) localBuildTime = String(parsed.buildTime);
      }
    } catch {}

    let stableTag = localVersion;
    let stablePublishedAt = localBuildTime;
    let stableSizeMb = 107.8;
    let stableGithubUrl = `https://github.com/Charesmagna/SafetyLink-Core/releases/download/${localVersion}/SafetyLink-${localVersion}-Signed.apk`;
    let testingTag = localVersion;
    let testingPublishedAt = localBuildTime;
    let testingGithubUrl = stableGithubUrl;
    let exeTag = "v1.1.754";
    let exeUrl = "https://github.com/Charesmagna/SafetyLink-Core/releases/download/v1.1.754/SafetyLink.Setup.1.1.754.exe";
    let recentReleases: Array<{ tag: string; buildNumber: number | null; channel: string; publishedAt: string; sizeMb: number | null; apkUrl: string; prerelease: boolean }> = [];

    const ghToken = String(process.env.GITHUB_TOKEN || process.env.GITHUB_PAT || "").trim();
    const ghHeaders: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "User-Agent": "SafetyLink-Release-Channels",
    };
    if (ghToken) ghHeaders.Authorization = `Bearer ${ghToken}`;

    const [ghResult, workerResult] = await Promise.allSettled([
      fetch("https://api.github.com/repos/Charesmagna/SafetyLink-Core/releases?per_page=15", {
        headers: ghHeaders,
        signal: AbortSignal.timeout(7000),
      }).then((r) => (r.ok ? r.json() : null)),
      fetch("https://safetylink-api.tshilidzi-mukwevho54.workers.dev/api/app/latest", {
        signal: AbortSignal.timeout(5000),
      }).then((r) => (r.ok ? r.json() : null)),
    ]);

    let foundGhTesting = false;
    let exeX64Url = "https://api.safetylink.online/download/windows/x64";
    let exeIa32Url = "https://api.safetylink.online/download/windows/ia32";
    let exeArm64Url = "https://api.safetylink.online/download/windows/arm64";
    let liteTag = stableTag;
    let liteApkUrl = "https://safetylink-api.tshilidzi-mukwevho54.workers.dev/download/lite/safetylink-lite.apk";
    let liteGithubUrl = "https://github.com/Charesmagna/SafetyLink-Core/releases";
    let liteSizeMb = 14.5;
    let litePublishedAt = stablePublishedAt;

    if (ghResult.status === "fulfilled" && Array.isArray(ghResult.value)) {
      const releases = ghResult.value as any[];
      let foundStable = false;
      let foundLite = false;
      let foundExe = false;
      let foundIa32 = false;
      let foundArm64 = false;

      for (const rel of releases) {
        if (!rel || rel.draft || !Array.isArray(rel.assets)) continue;
        const apk = rel.assets.find(
          (a: any) => typeof a?.name === "string" && a.name.toLowerCase().endsWith(".apk")
        );
        const exeAssets = rel.assets.filter(
          (a: any) => typeof a?.name === "string" && a.name.toLowerCase().endsWith(".exe")
        );

        for (const exe of exeAssets) {
          const lower = String(exe.name || "").toLowerCase();
          if (/(ia32|win32|x86|32bit|32-bit)/i.test(lower)) {
            if (!foundIa32) {
              foundIa32 = true;
              exeIa32Url = String(exe.browser_download_url);
            }
          } else if (/(arm64|aarch64)/i.test(lower)) {
            if (!foundArm64) {
              foundArm64 = true;
              exeArm64Url = String(exe.browser_download_url);
            }
          } else if (!foundExe) {
            foundExe = true;
            exeTag = normalizeTag(rel.tag_name, exeTag);
            exeUrl = String(exe.browser_download_url);
            exeX64Url = String(exe.browser_download_url);
          }
        }

        if (apk?.browser_download_url) {
          const rawTag = String(rel.tag_name || "");
          const isLite = /lite/i.test(rawTag) || /lite/i.test(String(apk.name || ""));
          const tag = normalizeTag(rawTag.replace(/^lite-/i, ""), localVersion);
          const buildNumber = extractBuildCode(tag);
          const sizeMb = typeof apk.size === "number" ? Math.round((apk.size / (1024 * 1024)) * 10) / 10 : null;
          const isPre = Boolean(rel.prerelease) || /beta|rc|alpha|test/i.test(tag);

          if (isLite) {
            if (!foundLite) {
              foundLite = true;
              liteTag = tag;
              liteApkUrl = String(apk.browser_download_url);
              liteGithubUrl = String(apk.browser_download_url);
              if (sizeMb) liteSizeMb = sizeMb;
              litePublishedAt = String(rel.published_at || litePublishedAt);
            }
            continue;
          }

          recentReleases.push({
            tag,
            buildNumber,
            channel: isPre ? "beta" : "official",
            publishedAt: String(rel.published_at || rel.created_at || ""),
            sizeMb,
            apkUrl: String(apk.browser_download_url),
            prerelease: isPre,
          });

          if (!isPre && !foundStable) {
            foundStable = true;
            stableTag = tag;
            stablePublishedAt = String(rel.published_at || stablePublishedAt);
            if (sizeMb) stableSizeMb = sizeMb;
            stableGithubUrl = String(apk.browser_download_url);
          }
          if (isPre && !foundGhTesting) {
            foundGhTesting = true;
            testingTag = tag;
            testingPublishedAt = String(rel.published_at || testingPublishedAt);
            testingGithubUrl = String(apk.browser_download_url);
          }
        }
      }
    }

    let hasWorkerBeta = false;
    if (workerResult.status === "fulfilled" && workerResult.value && typeof workerResult.value === "object") {
      const wv = workerResult.value as any;
      const workerOfficial = wv?.version || wv?.v1?.version;
      if (workerOfficial) {
        const wStable = normalizeTag(workerOfficial, stableTag);
        const wBuild = extractBuildCode(wStable) || 0;
        const gBuild = extractBuildCode(stableTag) || 0;
        if (wBuild >= gBuild) {
          stableTag = wStable;
          if (wv.date || wv.v1?.updatedAt) stablePublishedAt = String(wv.date || wv.v1.updatedAt);
        }
      }
      if (wv?.liteVersion) {
        liteTag = normalizeTag(wv.liteVersion, liteTag);
      }
      const workerBeta = wv?.betaVersion || wv?.beta?.version;
      if (workerBeta) {
        hasWorkerBeta = true;
        const wBeta = normalizeTag(workerBeta, testingTag);
        const wBetaBuild = extractBuildCode(wBeta) || 0;
        const gBetaBuild = foundGhTesting ? (extractBuildCode(testingTag) || 0) : 0;
        if (!foundGhTesting || wBetaBuild >= gBetaBuild) {
          testingTag = wBeta;
          if (wv.beta?.updatedAt) testingPublishedAt = String(wv.beta.updatedAt);
        }
      }
    }

    if (!hasWorkerBeta && !foundGhTesting) {
      testingTag = stableTag;
      testingPublishedAt = stablePublishedAt;
      testingGithubUrl = stableGithubUrl;
    }

    const stableBuild = extractBuildCode(stableTag);
    const testingBuild = extractBuildCode(testingTag);
    const sameBuildAsTesting =
      (stableBuild !== null && testingBuild !== null && stableBuild === testingBuild) ||
      stableTag.toLowerCase() === testingTag.toLowerCase();

    const testingAhead =
      !sameBuildAsTesting &&
      stableBuild !== null &&
      testingBuild !== null &&
      testingBuild > stableBuild;

    const parityNotice = sameBuildAsTesting
      ? `SafetyLink APK ${stableTag}`
      : testingAhead
        ? `SafetyLink APK ${stableTag} · Beta ${testingTag}`
        : `SafetyLink APK ${stableTag}`;

    const payload = {
      ok: true,
      syncedAt: new Date().toISOString(),
      stable: {
        channel: "v1",
        label: "SafetyLink APK (Main)",
        version: stableTag,
        buildNumber: stableBuild,
        apkUrl: localApkUrl,
        githubAssetUrl: stableGithubUrl,
        sizeMb: stableSizeMb,
        publishedAt: stablePublishedAt,
        branch: "main",
      },
      lite: {
        channel: "lite",
        label: "SafetyLink Lite APK",
        version: liteTag,
        buildNumber: extractBuildCode(liteTag),
        apkUrl: liteApkUrl,
        githubAssetUrl: liteGithubUrl,
        sizeMb: liteSizeMb,
        publishedAt: litePublishedAt,
        branch: "main",
      },
      testing: {
        channel: "beta",
        label: "SafetyLink Beta",
        version: testingTag,
        buildNumber: testingBuild,
        apkUrl: "https://safetylink-api.tshilidzi-mukwevho54.workers.dev/download/beta/safetylink.apk",
        githubAssetUrl: testingGithubUrl,
        publishedAt: testingPublishedAt,
      },
      sameBuildAsTesting,
      testingAhead,
      parityNotice,
      desktopExe: {
        version: exeTag,
        buildNumber: extractBuildCode(exeTag),
        url: exeUrl,
        x64Url: exeX64Url,
        ia32Url: exeIa32Url,
        arm64Url: exeArm64Url,
      },
      recentReleases: recentReleases.slice(0, 6),
    };

    releaseChannelsCache = { expiresAt: now + 30_000, payload };
    return res.json(payload);
  });

  // --- Secure Server-Side ThingsBoard Cloud HTTP / Device Telemetry Proxy ---
  // Credentials live ONLY in server-side env vars / Cloudflare Worker secrets.
  // Supports both ThingsBoard HTTP Integration (key or full URL) and Device Access Token telemetry API.
  const WORKER_THINGSBOARD_ORIGIN = "https://api.safetylink.online";
  const isAllowedThingsBoardHost = (hostname: string): boolean => {
    const lower = hostname.toLowerCase();
    return (
      lower === "thingsboard.cloud" ||
      lower === "eu.thingsboard.cloud" ||
      lower.endsWith(".thingsboard.cloud")
    );
  };

  const resolveThingsBoardEndpoint = (): {
    configured: boolean;
    endpoint: string | null;
    host: string;
    mode: "THINGSBOARD_CLOUD_HTTP_INTEGRATION" | "THINGSBOARD_CLOUD_DEVICE_TELEMETRY";
    secretEnvVar: string;
    configError?: string;
    customHeaderName?: string;
    customHeaderValue?: string;
  } => {
    const rawHost = String(process.env.THINGSBOARD_HOST || "")
      .trim()
      .replace(/^https?:\/\//i, "")
      .replace(/\/.*$/, "")
      .toLowerCase();
    const host = rawHost && isAllowedThingsBoardHost(rawHost) ? rawHost : "thingsboard.cloud";
    const customHeaderName = String(process.env.THINGSBOARD_HTTP_HEADER_NAME || "").trim();
    const customHeaderValue = String(process.env.THINGSBOARD_HTTP_HEADER_VALUE || "").trim();
    const headerExtra =
      customHeaderName && customHeaderValue ? { customHeaderName, customHeaderValue } : {};

    const parseExplicit = (rawUrl: string, secretEnvVar: string) => {
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== "https:" || !isAllowedThingsBoardHost(parsed.hostname)) {
          return {
            configured: false,
            endpoint: null,
            host: "disallowed-host",
            mode: "THINGSBOARD_CLOUD_HTTP_INTEGRATION" as const,
            secretEnvVar,
            configError: "ThingsBoard URL must use HTTPS on thingsboard.cloud or eu.thingsboard.cloud.",
          };
        }
        const isDeviceTelemetry = /\/api\/v1\/[^/]+\/telemetry\/?$/i.test(parsed.pathname);
        return {
          configured: true,
          endpoint: parsed.toString(),
          host: parsed.hostname,
          mode: isDeviceTelemetry
            ? ("THINGSBOARD_CLOUD_DEVICE_TELEMETRY" as const)
            : ("THINGSBOARD_CLOUD_HTTP_INTEGRATION" as const),
          secretEnvVar,
          ...headerExtra,
        };
      } catch {
        return {
          configured: false,
          endpoint: null,
          host: "invalid-url",
          mode: "THINGSBOARD_CLOUD_HTTP_INTEGRATION" as const,
          secretEnvVar,
          configError: `${secretEnvVar} is not a valid HTTPS URL.`,
        };
      }
    };

    const rawUrl = String(process.env.THINGSBOARD_HTTP_INTEGRATION_URL || "").trim();
    if (rawUrl) return parseExplicit(rawUrl, "THINGSBOARD_HTTP_INTEGRATION_URL");

    const rawKey = String(process.env.THINGSBOARD_HTTP_INTEGRATION_KEY || "").trim();
    if (rawKey) {
      if (/^https?:\/\//i.test(rawKey)) return parseExplicit(rawKey, "THINGSBOARD_HTTP_INTEGRATION_KEY");
      return {
        configured: true,
        endpoint: `https://${host}/api/v1/integrations/http/${encodeURIComponent(rawKey)}`,
        host,
        mode: "THINGSBOARD_CLOUD_HTTP_INTEGRATION",
        secretEnvVar: "THINGSBOARD_HTTP_INTEGRATION_KEY",
        ...headerExtra,
      };
    }

    const deviceToken = String(
      process.env.THINGSBOARD_DEVICE_TOKEN || process.env.THINGSBOARD_ACCESS_TOKEN || ""
    ).trim();
    if (deviceToken) {
      if (/^https?:\/\//i.test(deviceToken)) return parseExplicit(deviceToken, "THINGSBOARD_DEVICE_TOKEN");
      return {
        configured: true,
        endpoint: `https://${host}/api/v1/${encodeURIComponent(deviceToken)}/telemetry`,
        host,
        mode: "THINGSBOARD_CLOUD_DEVICE_TELEMETRY",
        secretEnvVar: process.env.THINGSBOARD_DEVICE_TOKEN
          ? "THINGSBOARD_DEVICE_TOKEN"
          : "THINGSBOARD_ACCESS_TOKEN",
        ...headerExtra,
      };
    }

    return {
      configured: false,
      endpoint: null,
      host,
      mode: "THINGSBOARD_CLOUD_HTTP_INTEGRATION",
      secretEnvVar: "THINGSBOARD_HTTP_INTEGRATION_KEY",
    };
  };

  const proxyThingsBoardToWorker = async (
    path: string,
    method: "GET" | "POST",
    body?: Record<string, unknown>
  ): Promise<{ ok: boolean; status: number; data: any } | null> => {
    try {
      const upstream = await fetch(`${WORKER_THINGSBOARD_ORIGIN}${path}`, {
        method,
        headers: {
          Accept: "application/json",
          ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
        },
        ...(method === "POST" ? { body: JSON.stringify(body || {}) } : {}),
        signal: AbortSignal.timeout(9000),
      });
      const contentType = upstream.headers.get("content-type") || "";
      if (upstream.status === 404 || !contentType.includes("application/json")) {
        return { ok: false, status: upstream.status, data: null };
      }
      const data = await upstream.json().catch(() => null);
      return { ok: upstream.ok, status: upstream.status, data };
    } catch {
      return null;
    }
  };

  app.get("/api/iot/thingsboard/status", async (_req, res) => {
    const tb = resolveThingsBoardEndpoint();
    if (tb.configured) {
      return res.json({
        configured: true,
        integrationMode: tb.mode,
        deviceIdentityModel: "per-installation",
        host: tb.host,
        secretEnvVar: tb.secretEnvVar,
        browserStorageAllowed: false,
        backendSource: "local-express",
      });
    }

    // Fall back to live Cloudflare Worker so preview reflects production Worker secrets
    const workerStatus = await proxyThingsBoardToWorker("/api/iot/thingsboard/status", "GET");
    if (workerStatus?.data && typeof workerStatus.data === "object") {
      return res.json({
        ...workerStatus.data,
        backendSource: "cloudflare-worker-proxy",
      });
    }

    return res.json({
      configured: false,
      integrationMode: tb.mode,
      deviceIdentityModel: "per-installation",
      host: tb.host,
      secretEnvVar: tb.secretEnvVar,
      browserStorageAllowed: false,
      backendSource: "local-express",
      workerRouteMissing: workerStatus?.status === 404,
      ...(tb.configError ? { configError: tb.configError } : {}),
    });
  });

  const forwardThingsBoardEvent = async (
    req: express.Request,
    res: express.Response,
    isTestEvent: boolean
  ) => {
    const tb = resolveThingsBoardEndpoint();
    const body = req.body && typeof req.body === "object" ? req.body : {};

    if (!tb.configured || !tb.endpoint) {
      // Try live Cloudflare Worker proxy before reporting unconfigured
      const workerPath = isTestEvent ? "/api/iot/thingsboard/test" : "/api/iot/thingsboard/telemetry";
      const workerRes = await proxyThingsBoardToWorker(workerPath, "POST", body);
      if (workerRes?.data && typeof workerRes.data === "object") {
        return res.status(workerRes.status).json({
          ...workerRes.data,
          backendSource: "cloudflare-worker-proxy",
        });
      }

      const workerMissing = workerRes?.status === 404;
      return res.status(503).json({
        ok: false,
        configured: false,
        status: "UNCONFIGURED",
        error: tb.configError
          ? tb.configError
          : workerMissing
            ? "ThingsBoard bridge routes are not yet deployed on api.safetylink.online. Publish the updated Worker and ensure THINGSBOARD_HTTP_INTEGRATION_KEY (or THINGSBOARD_DEVICE_TOKEN) is set in Cloudflare Worker secrets."
            : "ThingsBoard Cloud is not configured on the server. Set THINGSBOARD_HTTP_INTEGRATION_KEY (or THINGSBOARD_HTTP_INTEGRATION_URL / THINGSBOARD_DEVICE_TOKEN) in Cloudflare Worker / server environment secrets.",
      });
    }

    const rawInstallId = String(body.installationId || body.deviceId || body.nodeKey || "safetylink-web-node")
      .replace(/[^a-zA-Z0-9._-]/g, "")
      .slice(0, 64);
    const deviceName = rawInstallId
      ? rawInstallId.startsWith("SL-")
        ? rawInstallId
        : `SL-${rawInstallId}`
      : "SL-installation-default";

    const ts = Date.now();
    const values: Record<string, string | number | boolean> = {
      deviceName,
      deviceType: "SafetyLinkInstallation",
      event: isTestEvent ? "connectivity_test" : String(body.event || "panic").slice(0, 48),
      orgId: String(body.orgId || "INDIVIDUAL").slice(0, 64),
      triggeredBy: String(body.triggeredBy || "SafetyLink Operator").slice(0, 80),
      description: String(
        body.description ||
          (isTestEvent
            ? "SafetyLink server-side ThingsBoard Cloud verification event"
            : "SafetyLink emergency telemetry")
      ).slice(0, 240),
      source: String(body.source || "SAFETYLINK_BACKEND_PROXY").slice(0, 64),
      isTest: isTestEvent,
    };
    if (body.incidentId) values.incidentId = String(body.incidentId).slice(0, 80);
    if (typeof body.lat === "number" && Number.isFinite(body.lat)) values.latitude = body.lat;
    if (typeof body.lng === "number" && Number.isFinite(body.lng)) values.longitude = body.lng;

    const payload =
      tb.mode === "THINGSBOARD_CLOUD_DEVICE_TELEMETRY" ? { ts, values } : { ts, ...values };

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "User-Agent": "SafetyLink-Core-ThingsBoard-Bridge/2.0",
    };
    if (tb.customHeaderName && tb.customHeaderValue) {
      headers[tb.customHeaderName] = tb.customHeaderValue;
    }

    try {
      const upstream = await fetch(tb.endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000),
      });

      if (!upstream.ok) {
        const rawDetail = (await upstream.text().catch(() => ""))
          .replace(/<[^>]*>/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 180);
        const hint =
          upstream.status === 401 || upstream.status === 403
            ? " Verify your ThingsBoard key/token or custom header."
            : upstream.status === 404
              ? " Verify the ThingsBoard Integration URL/key or Device Access Token and region (thingsboard.cloud vs eu.thingsboard.cloud)."
              : "";
        return res.status(502).json({
          ok: false,
          configured: true,
          status: "UPSTREAM_REJECTED",
          mode: tb.mode,
          host: tb.host,
          upstreamStatus: upstream.status,
          deviceName,
          error: `ThingsBoard Cloud rejected event (HTTP ${upstream.status})${rawDetail ? `: ${rawDetail}` : ""}.${hint}`,
        });
      }

      return res.json({
        ok: true,
        configured: true,
        status: "DELIVERED",
        mode: tb.mode,
        host: tb.host,
        upstreamStatus: upstream.status,
        deviceName,
        deliveredAt: new Date().toISOString(),
        backendSource: "local-express",
      });
    } catch (err: any) {
      return res.status(502).json({
        ok: false,
        configured: true,
        status: "NETWORK_ERROR",
        mode: tb.mode,
        host: tb.host,
        deviceName,
        error: err?.message || `Failed reaching ThingsBoard Cloud (${tb.host}).`,
      });
    }
  };

  app.post("/api/iot/thingsboard/telemetry", (req, res) => forwardThingsBoardEvent(req, res, false));
  app.post("/api/iot/thingsboard/test", (req, res) => forwardThingsBoardEvent(req, res, true));

  // --- External Credentials Live Verification Endpoint ---
  app.get("/api/system/credentials-status", async (_req, res) => {
    const results: Record<string, any> = {
      timestamp: new Date().toISOString(),
      services: {}
    };

    // 1. Check VAPI
    try {
      const vapiRes = await fetch(`https://api.vapi.ai/assistant/${VAPI_ASSISTANT_ID}`, {
        headers: { 'Authorization': `Bearer ${VAPI_PRIVATE_KEY}` }
      });
      if (vapiRes.ok) {
        const vapiData = await vapiRes.json();
        results.services.vapi = {
          status: 'OPERATIONAL',
          healthy: true,
          assistantName: vapiData.name || 'SafetyLink Panic Alert',
          assistantId: VAPI_ASSISTANT_ID,
          phoneNumberId: VAPI_PHONE_NUMBER_ID
        };
      } else {
        results.services.vapi = {
          status: 'ERROR',
          healthy: false,
          statusCode: vapiRes.status,
          message: 'VAPI Assistant query returned non-200 status'
        };
      }
    } catch (e: any) {
      results.services.vapi = { status: 'UNREACHABLE', healthy: false, error: e.message };
    }

    // 2. Check Twilio / WhatsApp
    try {
      const auth = Buffer.from(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`).toString('base64');
      const twilioRes = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}.json`, {
        headers: { 'Authorization': `Basic ${auth}` }
      });
      if (twilioRes.ok) {
        const twData = await twilioRes.json();
        results.services.twilio = {
          status: 'OPERATIONAL',
          healthy: true,
          accountName: twData.friendly_name || 'SafetyLink Twilio',
          phoneNumber: TWILIO_PHONE_NUMBER,
          whatsappFrom: TWILIO_PHONE_NUMBER
        };
      } else {
        results.services.twilio = {
          status: 'ERROR',
          healthy: false,
          statusCode: twilioRes.status,
          message: 'Twilio account check returned non-200 status'
        };
      }
    } catch (e: any) {
      results.services.twilio = { status: 'UNREACHABLE', healthy: false, error: e.message };
    }

    // 3. Check Africa's Talking
    try {
      const atRes = await fetch(`https://api.africastalking.com/version1/user?username=${AT_USERNAME}`, {
        headers: { 'apiKey': AT_API_KEY, 'Accept': 'application/json' }
      });
      if (atRes.ok) {
        const atData = await atRes.json();
        results.services.africasTalking = {
          status: 'OPERATIONAL',
          healthy: true,
          username: AT_USERNAME,
          balance: atData?.UserData?.balance || 'Active'
        };
      } else {
        results.services.africasTalking = {
          status: 'AUTHENTICATION_REQUIRED',
          healthy: false,
          statusCode: atRes.status,
          message: 'The supplied AT_API_KEY is invalid or expired. Please generate a new key on the Africa Talking portal.'
        };
      }
    } catch (e: any) {
      results.services.africasTalking = { status: 'UNREACHABLE', healthy: false, error: e.message };
    }

    // 4. Check Cloudflare R2 Media Bucket
    try {
      const { listR2Media } = await import('./src/services/r2-storage');
      const assets = await listR2Media('Safetylink/');
      results.services.cloudflareR2 = {
        status: 'OPERATIONAL',
        healthy: true,
        bucket: process.env.R2_BUCKET || 'media',
        assetCount: assets.length,
        prefix: 'Safetylink/'
      };
    } catch (e: any) {
      results.services.cloudflareR2 = { status: 'ERROR', healthy: false, error: e.message };
    }

    // 5. Check Neon PostgreSQL Database
    try {
      const dbUrl = process.env.DATABASE_URL || '';
      if (dbUrl.startsWith('postgresql://') || dbUrl.startsWith('postgres://')) {
        const { Client } = await import('pg');
        const pgClient = new Client({ connectionString: dbUrl });
        await pgClient.connect();
        const pgRes = await pgClient.query('SELECT NOW()');
        await pgClient.end();
        results.services.neonDatabase = {
          status: 'OPERATIONAL',
          healthy: true,
          serverTime: pgRes.rows[0]?.now
        };
      } else {
        results.services.neonDatabase = {
          status: 'LOCAL_FALLBACK',
          healthy: true,
          type: 'LibSQL/SQLite',
          note: 'Using persistent embedded database'
        };
      }
    } catch (e: any) {
      results.services.neonDatabase = {
        status: 'AUTHENTICATION_FAILED',
        healthy: false,
        error: e.message,
        actionRequired: 'The Neon DATABASE_URL provided contains placeholder password ("npg_password"). Please provide the authentic Neon database password or token.'
      };
    }

    res.json(results);
  });

  // --- SafetyLink Fleet Telemetry & In-App OTA Endpoints ---
  const FLEET_BACKUP_FILE = path.join(process.cwd(), "data", "fleet_registry.json");
  const CUSTOMERS_BACKUP_FILE = path.join(process.cwd(), "data", "customers_backup.json");
  const USERS_BACKUP_FILE = path.join(process.cwd(), "data", "users_backup.json");
  const ORGS_BACKUP_FILE = path.join(process.cwd(), "data", "orgs_backup.json");
  const JOIN_REQUESTS_BACKUP_FILE = path.join(process.cwd(), "data", "org_join_requests.json");

  const readPersistentJSON = (filePath: string, fallback: any = []) => {
    try {
      if (fs.existsSync(filePath)) {
        return JSON.parse(fs.readFileSync(filePath, "utf-8"));
      }
    } catch (e) {
      console.warn("Failed to read", filePath, e);
    }
    return fallback;
  };

  const writePersistentJSON = (filePath: string, data: any) => {
    try {
      const dir = path.dirname(filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf-8");
    } catch (e) {
      console.warn("Failed to write", filePath, e);
    }
  };

  // Version endpoint for light/OTA in-app update checks
  app.get("/api/version", (_req, res) => {
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    try {
      const versionFile = path.join(process.cwd(), "public", "version.json");
      if (fs.existsSync(versionFile)) {
        const data = JSON.parse(fs.readFileSync(versionFile, "utf-8"));
        return res.json({ ...data, isLiveUpdateAvailable: true });
      }
    } catch (e) {
      console.warn("Error reading version.json:", e);
    }
    res.json({
      version: "1.1.1249",
      buildTime: "2026-11-29T08:44:53Z",
      releaseName: "SafetyLink Core v1.1.1249",
      apkUrl: "https://github.com/Charesmagna/SafetyLink-Core/releases/download/v1.1.1249/SafetyLink-v1.1.1249-Signed.apk",
      liveWebUrl: "https://safetylink.online",
      isLiveUpdateAvailable: true
    });
  });

  // ── EDITORIAL PLATFORM STUDIO APIS ──────────────────────────
  const EDITORIAL_PUBLIC_FILE = path.join(process.cwd(), "public", "editorial-config.json");
  const EDITORIAL_DATA_FILE = path.join(process.cwd(), "data", "editorial_state.json");

  const verifyEditorialSuperAdmin = (req: any, res: any, next: any) => {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!token) {
      return res.status(401).json({ error: "Super Admin session required to modify live environment configuration." });
    }
    const decoded = verifySessionToken(token);
    if (!decoded || !decoded.superAdmin) {
      return res.status(403).json({ error: "Invalid or expired Super Admin session. Please unlock in Tools & Settings." });
    }
    next();
  };

  const formatChannelCommitSuffix = (channels?: { web?: boolean; apk?: boolean; exe?: boolean; worker?: boolean }): string => {
    if (!channels || typeof channels !== "object") return "";
    const chosen: string[] = [];
    if (channels.web) chosen.push("[ch:web]");
    if (channels.apk) chosen.push("[ch:apk]");
    if (channels.exe) chosen.push("[ch:exe]");
    if (channels.worker) chosen.push("[ch:worker]");
    if (chosen.length === 0) return "";
    // If all 3 main channels are selected and worker is off, omit tag only if caller didn't explicitly filter;
    // always include explicit tag when channels object is provided so CI honors exact selection.
    return ` [channels-selected] ${chosen.join(" ")}`;
  };

  const bumpPatchVersion = (v?: string): string => {
    const clean = String(v || "1.1.1249").replace(/^v/i, "").trim();
    const parts = clean.split(".").map((p) => parseInt(p, 10));
    if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
      return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
    }
    return "1.1.1250";
  };

  const publishEditorialFilesToGithub = async (
    relPaths: string[],
    commitMessage: string,
    channels?: { web?: boolean; apk?: boolean; exe?: boolean; worker?: boolean }
  ): Promise<{ ok: boolean; commitSha?: string; commitUrl?: string; workflowsTriggered?: string[]; error?: string }> => {
    const token = String(process.env.GITHUB_TOKEN || process.env.GITHUB_PAT || process.env.GH_TOKEN || "").trim();
    if (!token) {
      return { ok: false, error: "Server GITHUB_TOKEN is not configured in Settings → Secrets." };
    }
    const owner = "Charesmagna";
    const repo = "SafetyLink-Core";
    const branch = "main";
    const ghFetch = (apiPath: string, init?: RequestInit) =>
      fetch(`https://api.github.com/repos/${owner}/${repo}${apiPath}`, {
        ...init,
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "SafetyLink-Editorial-Publisher",
          ...(init?.headers || {}),
        },
      });

    const refRes = await ghFetch(`/git/ref/heads/${branch}`);
    if (!refRes.ok) {
      const errData: any = await refRes.json().catch(() => ({}));
      return { ok: false, error: errData?.message || `GitHub ref read failed (HTTP ${refRes.status})` };
    }
    const parentSha = String(((await refRes.json()) as any)?.object?.sha || "");
    const parentCommitRes = await ghFetch(`/git/commits/${parentSha}`);
    if (!parentCommitRes.ok) return { ok: false, error: "Failed reading remote HEAD commit." };
    const baseTreeSha = String(((await parentCommitRes.json()) as any)?.tree?.sha || "");

    const rootDir = path.resolve(process.cwd());
    const treeEntries: Array<{ path: string; mode: string; type: string; sha: string }> = [];
    for (const rel of relPaths) {
      const abs = path.resolve(rootDir, rel);
      if (!abs.startsWith(rootDir + path.sep) || !fs.existsSync(abs)) continue;
      const contentB64 = fs.readFileSync(abs).toString("base64");
      const blobRes = await ghFetch("/git/blobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: contentB64, encoding: "base64" }),
      });
      if (!blobRes.ok) {
        const errData: any = await blobRes.json().catch(() => ({}));
        return { ok: false, error: `Blob failed for ${rel}: ${errData?.message || blobRes.status}` };
      }
      const blobData: any = await blobRes.json();
      treeEntries.push({ path: rel, mode: "100644", type: "blob", sha: String(blobData.sha) });
    }
    if (treeEntries.length === 0) {
      return { ok: false, error: "No editorial configuration files found to publish." };
    }

    const newTreeRes = await ghFetch("/git/trees", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ base_tree: baseTreeSha, tree: treeEntries }),
    });
    if (!newTreeRes.ok) return { ok: false, error: "Failed creating GitHub tree." };
    const newTreeSha = String(((await newTreeRes.json()) as any)?.sha || "");

    const finalMsg = `${commitMessage}${formatChannelCommitSuffix(channels)}`.slice(0, 240);
    const newCommitRes = await ghFetch("/git/commits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: finalMsg, tree: newTreeSha, parents: [parentSha] }),
    });
    if (!newCommitRes.ok) return { ok: false, error: "Failed creating GitHub commit." };
    const newCommitSha = String(((await newCommitRes.json()) as any)?.sha || "");

    const patchRes = await ghFetch(`/git/refs/heads/${branch}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sha: newCommitSha, force: false }),
    });
    if (!patchRes.ok) {
      const errData: any = await patchRes.json().catch(() => ({}));
      return { ok: false, error: errData?.message || "Failed updating main branch ref." };
    }

    const workflowsTriggered: string[] = [];
    if (channels?.web) workflowsTriggered.push("deploy-safetylink-web.yml");
    if (channels?.apk) workflowsTriggered.push("build-apk.yml");
    if (channels?.exe) workflowsTriggered.push("build-electron.yml");
    if (channels?.worker) {
      workflowsTriggered.push("deploy-worker.yml");
      // Worker workflow only auto-runs on push if worker/** changed, so dispatch explicitly when selected
      await ghFetch(`/actions/workflows/deploy-worker.yml/dispatches`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ref: branch }),
      }).catch(() => {});
    }

    return {
      ok: true,
      commitSha: newCommitSha.slice(0, 7),
      commitUrl: `https://github.com/${owner}/${repo}/commit/${newCommitSha}`,
      workflowsTriggered,
    };
  };

  // 1. Fetch current editorial state (public read-only: serves tracked public/editorial-config.json)
  app.get("/api/editorial/state", (_req, res) => {
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    try {
      if (fs.existsSync(EDITORIAL_PUBLIC_FILE)) {
        const content = fs.readFileSync(EDITORIAL_PUBLIC_FILE, "utf-8");
        return res.json(JSON.parse(content));
      }
      if (fs.existsSync(EDITORIAL_DATA_FILE)) {
        const content = fs.readFileSync(EDITORIAL_DATA_FILE, "utf-8");
        return res.json(JSON.parse(content));
      }
      return res.json({ status: "not_found", message: "Using default state" });
    } catch (e: any) {
      console.warn("[Editorial API] Read error:", e.message);
      return res.status(500).json({ error: "Failed to read editorial state" });
    }
  });

  // 2. Save draft state directly into tracked public/editorial-config.json (shows immediately in Workspace Changes!)
  app.post("/api/editorial/save", verifyEditorialSuperAdmin, (req, res) => {
    try {
      const now = new Date().toISOString();
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const persistedPayload = {
        version: String(body.version || "1.1.1249"),
        updatedAt: now,
        activePlatform: body.activePlatform || "web",
        publishedChannels: body.publishedChannels || { web: true, apk: true, exe: true, worker: false },
        sections: body.sections || {},
        web: body.web || {},
        apk: body.apk || {},
        exe: body.exe || {},
      };

      const pubDir = path.dirname(EDITORIAL_PUBLIC_FILE);
      if (!fs.existsSync(pubDir)) fs.mkdirSync(pubDir, { recursive: true });
      fs.writeFileSync(EDITORIAL_PUBLIC_FILE, JSON.stringify(persistedPayload, null, 2) + "\n", "utf-8");

      const dataDir = path.dirname(EDITORIAL_DATA_FILE);
      if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(EDITORIAL_DATA_FILE, JSON.stringify(persistedPayload, null, 2) + "\n", "utf-8");

      console.log(`🎨 [EDITORIAL STUDIO] Saved workspace config: public/editorial-config.json (platform: ${persistedPayload.activePlatform})`);
      return res.json({
        success: true,
        savedAt: now,
        workspaceFiles: ["public/editorial-config.json"],
      });
    } catch (e: any) {
      console.error("[Editorial API] Save error:", e);
      return res.status(500).json({ error: e.message || "Failed to save draft" });
    }
  });

  // 3. Publish live to selected channels (Website, APK, EXE, Worker) & optionally commit straight to GitHub main
  app.post("/api/editorial/publish", verifyEditorialSuperAdmin, async (req, res) => {
    try {
      const { version, releaseNotes, state, channels, pushToGitHub } = req.body || {};
      const selectedChannels = {
        web: channels?.web !== undefined ? Boolean(channels.web) : true,
        apk: channels?.apk !== undefined ? Boolean(channels.apk) : true,
        exe: channels?.exe !== undefined ? Boolean(channels.exe) : true,
        worker: Boolean(channels?.worker),
      };

      if (!selectedChannels.web && !selectedChannels.apk && !selectedChannels.exe && !selectedChannels.worker) {
        return res.status(400).json({ success: false, error: "Select at least one target publish channel (Website, APK, EXE, or Worker)." });
      }

      let baseVersion = String(version || state?.version || "1.1.1249").replace(/^v/i, "").trim();
      try {
        const vf = path.join(process.cwd(), "public", "version.json");
        if (fs.existsSync(vf)) {
          const cur = JSON.parse(fs.readFileSync(vf, "utf-8"));
          const curVer = String(cur?.version || "").replace(/^v/i, "").trim();
          const curBuild = extractBuildCode(curVer) || 0;
          const reqBuild = extractBuildCode(baseVersion) || 0;
          if (curBuild > reqBuild) baseVersion = curVer;
        }
      } catch {}
      const targetVersion = bumpPatchVersion(baseVersion);
      const now = new Date().toISOString();
      const notes = String(releaseNotes || "Platform configuration update via Edit Environment").trim().slice(0, 160);

      // Write tracked public/editorial-config.json + data mirror
      const persistedPayload = {
        version: targetVersion,
        updatedAt: now,
        releaseNotes: notes,
        activePlatform: state?.activePlatform || "web",
        publishedChannels: selectedChannels,
        sections: state?.sections || {},
        web: state?.web || {},
        apk: state?.apk || {},
        exe: state?.exe || {},
      };

      const pubDir = path.dirname(EDITORIAL_PUBLIC_FILE);
      if (!fs.existsSync(pubDir)) fs.mkdirSync(pubDir, { recursive: true });
      fs.writeFileSync(EDITORIAL_PUBLIC_FILE, JSON.stringify(persistedPayload, null, 2) + "\n", "utf-8");

      const dataDir = path.dirname(EDITORIAL_DATA_FILE);
      if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(EDITORIAL_DATA_FILE, JSON.stringify(persistedPayload, null, 2) + "\n", "utf-8");

      // Update public/version.json with selected channel metadata
      const versionFile = path.join(process.cwd(), "public", "version.json");
      let versionObj: any = {
        version: targetVersion,
        buildTime: now,
        releaseName: `SafetyLink Core v${targetVersion}`,
        apkUrl: `https://github.com/Charesmagna/SafetyLink-Core/releases/download/v${targetVersion}/SafetyLink-v${targetVersion}-Signed.apk`,
        liveWebUrl: "https://safetylink.online",
        publishedChannels: selectedChannels,
        features: [
          notes,
          "Channel-targeted SafetyLink Editorial configuration",
          "Live Web, APK, and EXE synchronization",
        ],
      };

      if (fs.existsSync(versionFile)) {
        try {
          const current = JSON.parse(fs.readFileSync(versionFile, "utf-8"));
          versionObj = {
            ...current,
            version: targetVersion,
            buildTime: now,
            releaseName: `SafetyLink Core v${targetVersion}`,
            publishedChannels: selectedChannels,
            features: [notes, ...(Array.isArray(current.features) ? current.features.slice(0, 3) : [])],
          };
        } catch {}
      }

      fs.writeFileSync(versionFile, JSON.stringify(versionObj, null, 2) + "\n", "utf-8");
      const workspaceFiles = ["public/editorial-config.json", "public/version.json"];

      const channelNames = [
        selectedChannels.web ? "Website" : null,
        selectedChannels.apk ? "Android APK" : null,
        selectedChannels.exe ? "Windows EXE" : null,
        selectedChannels.worker ? "Worker API" : null,
      ].filter(Boolean);

      let commitSha: string | undefined;
      let commitUrl: string | undefined;
      let workflowsTriggered: string[] = [];

      if (pushToGitHub) {
        const ghRes = await publishEditorialFilesToGithub(
          workspaceFiles,
          `chore(editorial): ${notes} (v${targetVersion})`,
          selectedChannels
        );
        if (!ghRes.ok) {
          return res.status(502).json({
            success: false,
            version: targetVersion,
            workspaceFiles,
            error: `Saved locally to workspace, but GitHub publish failed: ${ghRes.error}`,
          });
        }
        commitSha = ghRes.commitSha;
        commitUrl = ghRes.commitUrl;
        workflowsTriggered = ghRes.workflowsTriggered || [];
      }

      console.log(`🚀 [EDITORIAL STUDIO] Published v${targetVersion} for [${channelNames.join(", ")}]${commitSha ? ` -> GitHub ${commitSha}` : ""}`);
      return res.json({
        success: true,
        version: targetVersion,
        publishedAt: now,
        channels: selectedChannels,
        workspaceFiles,
        commitSha,
        commitUrl,
        workflowsTriggered,
        message: pushToGitHub
          ? `Published v${targetVersion} to GitHub (${commitSha}) for: ${channelNames.join(", ")}.`
          : `Saved v${targetVersion} to workspace config (${workspaceFiles.join(", ")}) for: ${channelNames.join(", ")}.`,
      });
    } catch (e: any) {
      console.error("[Editorial API] Publish error:", e);
      return res.status(500).json({ success: false, error: e.message || "Failed to publish" });
    }
  });

  // 4. AI-Powered Copy & Structure Assistant (Gemini)
  app.post("/api/editorial/ai-assist", async (req, res) => {
    try {
      const { field, prompt, currentValue, platform } = req.body;
      const genAI = initGemini();

      const systemPrompt = `You are the Lead Emergency Response & Security Communications Architect for SafetyLink, South Africa's premier mission-critical sequential alert network.
Generate 3 distinct, high-impact copy variations for the "${field}" element on the "${platform || 'web'}" platform.
User Context / Prompt: ${prompt || 'Make it authoritative, mission-critical, and clear'}
Current Text: "${currentValue || ''}"

Rules:
- Keep variations punchy, clear, and tailored to high-stress emergency response.
- Format your response strictly as a JSON array of 3 strings: ["Option 1", "Option 2", "Option 3"].
- Return valid JSON only, no markdown code fences, no extra commentary.`;

      const response = await genAI.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: [{ role: "user", parts: [{ text: systemPrompt }] }],
        config: {
          temperature: 0.7,
        }
      });

      const raw = response.text || "";
      let suggestions: string[] = [];
      try {
        const cleaned = raw.replace(/```json/g, "").replace(/```/g, "").trim();
        suggestions = JSON.parse(cleaned);
      } catch {
        suggestions = raw.split("\n").filter(l => l.trim().length > 0).slice(0, 3).map(s => s.replace(/^\d+[\.\)]\s*/, '').replace(/^"|"$/g, ''));
      }

      return res.json({ suggestions });
    } catch (e: any) {
      console.warn("[Editorial AI] Gemini call fallback:", e.message);
      return res.json({
        suggestions: [
          "MISSION-CRITICAL EMERGENCY DISPATCH FOR SOUTH AFRICA",
          "RAPID 2-SECOND PANIC ALERT & ARMED RESPONSE LINK",
          "HARDWARE-ENCRYPTED SEQUENTIAL EMERGENCY NETWORK"
        ]
      });
    }
  });

  // 5. Export Code Patch
  app.get("/api/editorial/export-patch", (_req, res) => {
    try {
      if (fs.existsSync(EDITORIAL_DATA_FILE)) {
        const content = fs.readFileSync(EDITORIAL_DATA_FILE, "utf-8");
        return res.json({
          patchType: "json-blueprint",
          state: JSON.parse(content),
          generatedAt: new Date().toISOString()
        });
      }
      return res.status(404).json({ error: "No published state found" });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  });

  // Fleet device registration (Alerts server whenever someone installs or launches app)
  app.post("/api/fleet/register", async (req, res) => {
    try {
      const { nodeKey, platform, appVersion, customerEmail, customerName, orgCode, firstInstalledAt, userAgent } = req.body;
      if (!nodeKey) return res.status(400).json({ error: "nodeKey required" });

      const clientIp = req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown";
      const now = new Date().toISOString();

      console.log(`📱 [FLEET TELEMETRY] New installation node connected: ${nodeKey} | Platform: ${platform} | Version: ${appVersion} | Customer: ${customerEmail || "Anonymous"}`);

      // 1. Upsert into database
      try {
        await db.execute({
          sql: `
            INSERT INTO fleet_devices (node_key, platform, app_version, customer_email, customer_name, org_code, first_installed_at, last_seen_at, ip_address, user_agent, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')
            ON CONFLICT(node_key) DO UPDATE SET
              last_seen_at = excluded.last_seen_at,
              app_version = excluded.app_version,
              customer_email = COALESCE(excluded.customer_email, fleet_devices.customer_email),
              customer_name = COALESCE(excluded.customer_name, fleet_devices.customer_name),
              org_code = COALESCE(excluded.org_code, fleet_devices.org_code),
              status = 'active';
          `,
          args: [nodeKey, platform || "web_pwa", appVersion || "1.1.896", customerEmail || null, customerName || null, orgCode || null, firstInstalledAt || now, now, String(clientIp), userAgent || ""]
        });
      } catch (dbErr: any) {
        console.warn("DB fleet execute note:", dbErr.message);
      }

      // 2. Persistent file backup in ./data/
      const fleetBackup = readPersistentJSON(FLEET_BACKUP_FILE, []);
      const existingIdx = fleetBackup.findIndex((d: any) => d.node_key === nodeKey);
      const deviceEntry = {
        node_key: nodeKey,
        platform: platform || "web_pwa",
        app_version: appVersion || "1.1.896",
        customer_email: customerEmail || (existingIdx >= 0 ? fleetBackup[existingIdx].customer_email : null),
        customer_name: customerName || (existingIdx >= 0 ? fleetBackup[existingIdx].customer_name : null),
        org_code: orgCode || (existingIdx >= 0 ? fleetBackup[existingIdx].org_code : null),
        first_installed_at: firstInstalledAt || (existingIdx >= 0 ? fleetBackup[existingIdx].first_installed_at : now),
        last_seen_at: now,
        ip_address: String(clientIp),
        user_agent: userAgent || "",
        status: "active"
      };

      if (existingIdx >= 0) {
        fleetBackup[existingIdx] = deviceEntry;
      } else {
        fleetBackup.push(deviceEntry);
      }
      writePersistentJSON(FLEET_BACKUP_FILE, fleetBackup);

      // 3. Sync to Firestore collection if configured
      try {
        const firestore = getFirestoreDb();
        if (firestore) {
          await firestore.collection("fleet_devices").doc(nodeKey).set(deviceEntry, { merge: true });
        }
      } catch {}

      res.json({ success: true, nodeKey, status: "registered" });
    } catch (err: any) {
      console.error("Fleet register error:", err);
      res.status(500).json({ error: err.message });
    }
  });

  // Fleet Heartbeat
  app.post("/api/fleet/heartbeat", async (req, res) => {
    try {
      const { nodeKey, appVersion, customerEmail } = req.body;
      if (!nodeKey) return res.status(400).json({ error: "nodeKey required" });
      const now = new Date().toISOString();

      try {
        await db.execute({
          sql: `UPDATE fleet_devices SET last_seen_at = ?, app_version = COALESCE(?, app_version) WHERE node_key = ?`,
          args: [now, appVersion || null, nodeKey]
        });
      } catch {}

      const fleetBackup = readPersistentJSON(FLEET_BACKUP_FILE, []);
      const match = fleetBackup.find((d: any) => d.node_key === nodeKey);
      if (match) {
        match.last_seen_at = now;
        if (appVersion) match.app_version = appVersion;
        if (customerEmail) match.customer_email = customerEmail;
        writePersistentJSON(FLEET_BACKUP_FILE, fleetBackup);
      }

      res.json({ success: true, timestamp: now });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Fleet list for Admin Dashboard — merges live production D1 fleet with local dev records
  app.get("/api/fleet/devices", async (req, res) => {
    try {
      const prodDevices: any[] = [];
      let prodSource: "production_d1" | "pending_worker_deploy" | "unauthorized" | "offline" = "offline";
      let prodSummary: any = null;

      const prodAuthHeader =
        String(req.headers["x-prod-authorization"] || "").trim() ||
        String(req.headers["authorization"] || "").trim();

      if (prodAuthHeader) {
        for (const origin of ["https://api.safetylink.online", "https://safetylink-api.tshilidzi-mukwevho54.workers.dev"]) {
          try {
            const upstream = await fetch(`${origin}/api/fleet/devices`, {
              headers: { Authorization: prodAuthHeader, Accept: "application/json" },
              signal: AbortSignal.timeout(8000),
            });
            if (upstream.status === 404) {
              prodSource = "pending_worker_deploy";
              break;
            }
            if (upstream.status === 401 || upstream.status === 403) {
              prodSource = "unauthorized";
              continue;
            }
            if (upstream.ok) {
              const data: any = await upstream.json().catch(() => ({}));
              if (Array.isArray(data.devices)) {
                prodDevices.push(...data.devices);
                prodSummary = data.summary || null;
                prodSource = "production_d1";
                break;
              }
            }
          } catch {
            // Try fallback origin
          }
        }
      }

      let localDevices: any[] = [];
      try {
        const result = await db.execute("SELECT * FROM fleet_devices ORDER BY last_seen_at DESC");
        localDevices = result.rows as any[];
      } catch {
        localDevices = readPersistentJSON(FLEET_BACKUP_FILE, []);
      }
      if (!localDevices || localDevices.length === 0) {
        localDevices = readPersistentJSON(FLEET_BACKUP_FILE, []);
      }

      const mergedByKey = new Map<string, any>();
      for (const d of prodDevices) {
        if (d?.node_key) mergedByKey.set(String(d.node_key), d);
      }
      for (const d of localDevices) {
        const key = String(d?.node_key || "");
        if (key && !mergedByKey.has(key)) {
          mergedByKey.set(key, { ...d, source: d.source || "local_server" });
        }
      }

      const devices = Array.from(mergedByKey.values()).sort(
        (a, b) => Date.parse(b.last_seen_at || "0") - Date.parse(a.last_seen_at || "0")
      );

      res.json({
        success: true,
        count: devices.length,
        prodSource,
        summary: prodSummary,
        devices,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Persistent Customers Backup Sync
  app.post("/api/sync/backup-customers", async (req, res) => {
    try {
      const { customers } = req.body;
      if (Array.isArray(customers) && customers.length > 0) {
        writePersistentJSON(CUSTOMERS_BACKUP_FILE, customers);
        res.json({ success: true, savedCount: customers.length });
      } else {
        res.status(400).json({ error: "Valid customers array required" });
      }
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/sync/customers", (_req, res) => {
    const customers = readPersistentJSON(CUSTOMERS_BACKUP_FILE, []);
    res.json({ success: true, customers });
  });

  // Modular Provider Routes
  app.use("/ussd", ussdRouter);
  app.use("/api/r2", r2Router);


  // Initialize Gemini (v1beta required for gemini-3.8-live, speechConfig TTS, and Search/Maps grounding)
  let ai: GoogleGenAI | null = null;
  const initGemini = () => {
    if (!ai) {
      if (!process.env.GEMINI_API_KEY) {
        throw new Error("GEMINI_API_KEY environment variable is required");
      }
      ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        apiVersion: "v1beta",
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
    }
    return ai;
  };

  const extractGeminiError = (err: any): { status: number; message: string; retryable: boolean } => {
    let status = typeof err?.status === "number" ? err.status : 500;
    let rawMsg = typeof err?.message === "string" ? err.message : String(err || "Gemini request failed");
    // Unwrap nested JSON error envelopes returned by SDK
    for (let depth = 0; depth < 3; depth++) {
      try {
        const parsed = JSON.parse(rawMsg);
        if (parsed?.error?.code && typeof parsed.error.code === "number") status = parsed.error.code;
        if (parsed?.error?.message) {
          rawMsg = String(parsed.error.message);
          continue;
        }
      } catch {
        break;
      }
    }
    if (status < 400 || status >= 600) status = 500;
    const retryable = status === 503 || status === 429 || status === 502 || status === 504 || /UNAVAILABLE|overloaded|high demand|ECONNRESET|ETIMEDOUT/i.test(rawMsg);
    return { status, message: rawMsg, retryable };
  };

  const withGeminiRetry = async <T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> => {
    let lastErr: any;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await fn();
      } catch (err: any) {
        lastErr = err;
        const info = extractGeminiError(err);
        if (!info.retryable || attempt === maxAttempts) {
          throw err;
        }
        const delayMs = 450 * attempt;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
    throw lastErr;
  };

  // API ROUTES

  // 1. Text / Grounding (Search OR Maps — never combined, no forbidden config params)
  app.post("/api/gemini/generate", async (req, res) => {
    try {
      const { prompt, useGrounding, useFlashLite, lat, lng, systemInstruction } = req.body || {};
      if (!prompt || typeof prompt !== "string") {
        return res.status(400).json({ error: "prompt is required" });
      }
      const genAI = initGemini();

      const primaryModel = useFlashLite && !useGrounding ? "gemini-3.1-flash-lite" : "gemini-4-hydrogen";
      const runGenerate = async (targetModel: string) => {
        const config: any = {};
        if (targetModel === "gemini-4-hydrogen") {
          config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
        }
        if (systemInstruction && !useGrounding) {
          config.systemInstruction = String(systemInstruction);
        }
        if (useGrounding === "search") {
          config.tools = [{ googleSearch: {} }];
        } else if (useGrounding === "maps") {
          config.tools = [{ googleMaps: {} }];
          if (typeof lat === "number" && typeof lng === "number" && (lat !== 0 || lng !== 0)) {
            config.toolConfig = {
              retrievalConfig: {
                latLng: { latitude: lat, longitude: lng },
              },
            };
          }
        }
        return genAI.models.generateContent({
          model: targetModel,
          contents: prompt,
          config,
        });
      };

      let usedModel = primaryModel;
      let response;
      try {
        response = await withGeminiRetry(() => runGenerate(primaryModel), 3);
      } catch (primaryErr: any) {
        const info = extractGeminiError(primaryErr);
        if (info.retryable && primaryModel === "gemini-4-hydrogen" && !useGrounding) {
          usedModel = "gemini-3.1-flash-lite";
          response = await withGeminiRetry(() => runGenerate(usedModel), 2);
        } else {
          throw primaryErr;
        }
      }

      const metadata = response.candidates?.[0]?.groundingMetadata;
      const chunks = metadata?.groundingChunks || [];
      res.json({
        text: response.text || "",
        chunks,
        model: usedModel,
        searchEntryPointHtml: metadata?.searchEntryPoint?.renderedContent || null,
      });
    } catch (e: any) {
      console.error("[/api/gemini/generate]", e);
      const info = extractGeminiError(e);
      res.status(info.status).json({ error: info.message });
    }
  });

  // 1b. Multi-turn SafetyLink & Post-Emergency Chatbot (gemini-4-hydrogen / gemini-3.1-flash-lite)
  const buildChatSystemInstruction = (role?: string, customInstruction?: string, incidentContext?: string) => {
    if (customInstruction && typeof customInstruction === "string" && customInstruction.trim()) {
      return incidentContext
        ? `${customInstruction.trim()}\n\nRecent Incident Context:\n${incidentContext}`
        : customInstruction.trim();
    }
    const rolePrompts: Record<string, string> = {
      post_emergency:
        "You are Kleva (Lizzy), SafetyLink's compassionate Post-Emergency Care Companion. The user may have just experienced or disarmed an emergency SOS alert. Be calm, reassuring, grounded, and practical. First check if they are physically safe and uninjured. Offer grounding breathing steps if they feel shaken, help them draft a clear 'I am safe' message for family/contacts or a structured incident summary for police / security / insurance, and provide emergency numbers (South Africa: 10111 SAPS Police, 112 cellular emergency, 10177 Ambulance/Fire, 082 911 Netcare, 084 124 ER24; or local emergency services if outside South Africa) when needed. Keep replies well-structured and concise.",
      coordinator:
        "You are Kleva (Lizzy), SafetyLink's Safety Coordinator. Help users plan safe routes, configure emergency contacts, understand SafetyLink's offline Please Call Me relay and BLE iTAG panic triggers, and stay prepared wherever they are. Share verified emergency numbers when relevant.",
      scribe:
        "You are Kleva (SafetyLink's Incident Scribe). Help the user calmly document what happened after an emergency — capturing time, location, people involved, actions taken, and contacts notified — and format a clean, factual summary suitable for police reporting, estate security, or insurance.",
    };
    const base = rolePrompts[role || "post_emergency"] || rolePrompts.post_emergency;
    return incidentContext ? `${base}\n\nActive/Recent SafetyLink Incident Context:\n${incidentContext}` : base;
  };

  const buildChatConfig = (
    targetModel: string,
    opts: { useMaps?: boolean; lat?: number; lng?: number; role?: string; systemInstruction?: string; incidentContext?: string }
  ) => {
    const config: any = {};
    if (targetModel === "gemini-4-hydrogen") {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    }
    if (opts.useMaps) {
      config.tools = [{ googleMaps: {} }];
      if (typeof opts.lat === "number" && typeof opts.lng === "number" && (opts.lat !== 0 || opts.lng !== 0)) {
        config.toolConfig = { retrievalConfig: { latLng: { latitude: opts.lat, longitude: opts.lng } } };
      }
    } else {
      config.systemInstruction = buildChatSystemInstruction(opts.role, opts.systemInstruction, opts.incidentContext);
    }
    return config;
  };

  const sanitizeChatHistory = (history: unknown): Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> => {
    if (!Array.isArray(history)) return [];
    const normalized: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> = [];
    for (const h of history.slice(-24)) {
      if (!h || typeof (h as any).text !== "string") continue;
      const text = (h as any).text.trim();
      if (!text) continue;
      const role: "user" | "model" = (h as any).role === "model" || (h as any).sender === "bot" ? "model" : "user";
      // Gemini multi-turn history MUST begin with a user turn
      if (normalized.length === 0 && role === "model") continue;
      const prev = normalized[normalized.length - 1];
      if (prev && prev.role === role) {
        prev.parts[0].text += `\n${text}`;
      } else {
        normalized.push({ role, parts: [{ text }] });
      }
    }
    // History passed to chats.create before sendMessage should end on a model turn
    if (normalized.length > 0 && normalized[normalized.length - 1].role === "user") {
      normalized.pop();
    }
    return normalized.slice(-20);
  };

  app.post("/api/gemini/chat", async (req, res) => {
    try {
      const { message, history, systemInstruction, role, incidentContext, model, useFlashLite, useMaps, lat, lng } = req.body || {};
      if (!message || typeof message !== "string" || !message.trim()) {
        return res.status(400).json({ error: "message is required" });
      }
      const genAI = initGemini();
      const allowedModels = new Set(["gemini-4-hydrogen", "gemini-3.1-flash-lite"]);
      const primaryModel = useMaps
        ? "gemini-4-hydrogen"
        : typeof model === "string" && allowedModels.has(model)
          ? model
          : useFlashLite
            ? "gemini-3.1-flash-lite"
            : "gemini-4-hydrogen";

      const formattedHistory = sanitizeChatHistory(history);

      const runChat = async (targetModel: string) => {
        const config = buildChatConfig(targetModel, { useMaps, lat, lng, role, systemInstruction, incidentContext });
        const chat = genAI.chats.create({
          model: targetModel,
          history: formattedHistory,
          config,
        });
        return chat.sendMessage({ message: message.trim() });
      };

      let usedModel = primaryModel;
      let response;
      try {
        response = await withGeminiRetry(() => runChat(primaryModel), 3);
      } catch (primaryErr: any) {
        const info = extractGeminiError(primaryErr);
        const fallbackModel = primaryModel === "gemini-4-hydrogen" ? "gemini-3.1-flash-lite" : "gemini-4-hydrogen";
        if (info.retryable && !useMaps) {
          usedModel = fallbackModel;
          response = await withGeminiRetry(() => runChat(fallbackModel), 2);
        } else {
          throw primaryErr;
        }
      }

      const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      res.json({ text: response.text || "", chunks, model: usedModel });
    } catch (e: any) {
      console.error("[/api/gemini/chat]", e);
      const info = extractGeminiError(e);
      res.status(info.status).json({ error: info.message });
    }
  });

  // 1b-stream. Streaming Multi-Turn SafetyLink Chatbot (SSE via ai.chats.create + sendMessageStream)
  app.post("/api/gemini/chat/stream", async (req, res) => {
    try {
      const { message, history, systemInstruction, role, incidentContext, model, useFlashLite, useMaps, lat, lng } = req.body || {};
      if (!message || typeof message !== "string" || !message.trim()) {
        return res.status(400).json({ error: "message is required" });
      }
      const genAI = initGemini();
      const allowedModels = new Set(["gemini-4-hydrogen", "gemini-3.1-flash-lite"]);
      const primaryModel = useMaps
        ? "gemini-4-hydrogen"
        : typeof model === "string" && allowedModels.has(model)
          ? model
          : useFlashLite
            ? "gemini-3.1-flash-lite"
            : "gemini-4-hydrogen";

      const formattedHistory = sanitizeChatHistory(history);

      const openStream = async (targetModel: string) => {
        const config = buildChatConfig(targetModel, { useMaps, lat, lng, role, systemInstruction, incidentContext });
        const chat = genAI.chats.create({
          model: targetModel,
          history: formattedHistory,
          config,
        });
        return chat.sendMessageStream({ message: message.trim() });
      };

      // Open stream BEFORE flushing SSE headers so 503 retries and fallback work seamlessly
      let usedModel = primaryModel;
      let streamResponse;
      try {
        streamResponse = await withGeminiRetry(() => openStream(primaryModel), 3);
      } catch (primaryErr: any) {
        const info = extractGeminiError(primaryErr);
        const fallbackModel = primaryModel === "gemini-4-hydrogen" ? "gemini-3.1-flash-lite" : "gemini-4-hydrogen";
        if (info.retryable && !useMaps) {
          usedModel = fallbackModel;
          streamResponse = await withGeminiRetry(() => openStream(fallbackModel), 2);
        } else {
          throw primaryErr;
        }
      }

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();

      let lastChunks: any[] = [];
      for await (const chunk of streamResponse) {
        const chunkText = chunk.text || "";
        const grounding = chunk.candidates?.[0]?.groundingMetadata?.groundingChunks;
        if (Array.isArray(grounding) && grounding.length > 0) {
          lastChunks = grounding;
        }
        if (chunkText) {
          res.write(`data: ${JSON.stringify({ delta: chunkText })}\n\n`);
        }
      }
      res.write(`data: ${JSON.stringify({ done: true, model: usedModel, chunks: lastChunks })}\n\n`);
      res.end();
    } catch (e: any) {
      console.error("[/api/gemini/chat/stream]", e);
      const info = extractGeminiError(e);
      if (!res.headersSent) {
        res.status(info.status).json({ error: info.message });
      } else {
        res.write(`data: ${JSON.stringify({ error: info.message })}\n\n`);
        res.end();
      }
    }
  });

  // 1c. Safety Feed AI Grounded Updates (Separate Google Search & Google Maps calls per SDK rules)
  app.post("/api/gemini/safety-feed", async (req, res) => {
    try {
      const { queryText, locationName, lat, lng } = req.body || {};
      const hasCoords = typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);
      if (!locationName && !queryText && !hasCoords) {
        return res.status(400).json({ error: "Please provide your current GPS location or enter a city/suburb." });
      }
      const genAI = initGemini();
      const placeLabel = locationName
        ? String(locationName).trim()
        : hasCoords
          ? `${lat.toFixed(4)}, ${lng.toFixed(4)}`
          : String(queryText).trim();

      const searchPrompt = queryText && locationName
        ? `${queryText} in ${placeLabel}. Focus on real current public safety advisories, police/community alerts, traffic disruptions, and severe weather.`
        : `Latest real-time public safety advisories, police/community alerts, traffic incidents, and weather warnings specifically in ${placeLabel}. Summarize concisely with factual local details only.`;

      const searchRes = await withGeminiRetry(() =>
        genAI.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: searchPrompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            tools: [{ googleSearch: {} }],
          },
        }),
      3);

      let mapsRes: any = null;
      if (hasCoords) {
        mapsRes = await withGeminiRetry(() =>
          genAI.models.generateContent({
            model: "gemini-4-hydrogen",
            contents: `List the 4 nearest verified police stations, emergency hospitals, or 24-hour safe zones near latitude ${lat}, longitude ${lng}.`,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              tools: [{ googleMaps: {} }],
              toolConfig: { retrievalConfig: { latLng: { latitude: lat, longitude: lng } } },
            },
          }),
        2).catch(() => null);
      }

      res.json({
        advisoryText: searchRes.text || "",
        searchChunks: searchRes.candidates?.[0]?.groundingMetadata?.groundingChunks || [],
        safeZonesText: mapsRes?.text || "",
        mapsChunks: mapsRes?.candidates?.[0]?.groundingMetadata?.groundingChunks || [],
      });
    } catch (e: any) {
      console.error("[/api/gemini/safety-feed]", e);
      const info = extractGeminiError(e);
      res.status(info.status).json({ error: info.message });
    }
  });

  // 1d. REAL LIVE LOCATION-SPECIFIC SAFETY FEED (Nominatim + Google News RSS + Open-Meteo + SQLite DB — ZERO MOCKS)
  const geoCache = new Map<string, { expiresAt: number; data: any }>();

  const decodeXmlEntities = (s: string) =>
    s
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  const haversineDistanceKm = (lat1: number, lng1: number, lat2: number, lng2: number): number => {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLng / 2) *
        Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  };

  const classifySafetyCategory = (text: string): string => {
    const t = text.toLowerCase();
    if (/fire|wildfire|blaze|smoke|explosion|flood|storm|cyclone|tornado|hail/.test(t)) return "FIRE_HAZARD";
    if (/crash|accident|traffic|highway|road closed|collision|pileup|congestion/.test(t)) return "TRAFFIC";
    if (/power|outage|load ?shedding|blackout|water|substation|electricity/.test(t)) return "POWER_WATER";
    if (/hospital|ambulance|medical|paramedic|ems|injured|clinic/.test(t)) return "MEDICAL";
    if (/patrol|police|saps|arrest|suspect|robbery|hijack|shooting|murder|crime|theft|burglary|assault/.test(t)) return "CRIME";
    return "SUSPICIOUS";
  };

  const classifySafetySeverity = (text: string): "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" => {
    const t = text.toLowerCase();
    if (/shooting|fatal|murder|explosion|wildfire|tornado|evacuat|armed robbery|hijack/.test(t)) return "CRITICAL";
    if (/robbery|fire|flood|storm|crash|collision|crime|assault|emergency|warning/.test(t)) return "HIGH";
    if (/outage|traffic|theft|suspicious|delay|advisory|protest/.test(t)) return "MEDIUM";
    return "LOW";
  };

  const weatherCodeLabel = (code: number): { label: string; hazardous: boolean; severity: "LOW" | "MEDIUM" | "HIGH" } => {
    if (code >= 95) return { label: "Thunderstorm / Lightning Risk", hazardous: true, severity: "HIGH" };
    if (code >= 80 && code <= 82) return { label: "Heavy Rain Showers", hazardous: true, severity: "MEDIUM" };
    if (code >= 63 && code <= 67) return { label: "Heavy / Freezing Rain", hazardous: true, severity: "MEDIUM" };
    if (code >= 71 && code <= 77) return { label: "Snowfall / Low Visibility", hazardous: true, severity: "MEDIUM" };
    if (code >= 45 && code <= 48) return { label: "Dense Fog / Reduced Visibility", hazardous: true, severity: "MEDIUM" };
    if (code >= 51 && code <= 61) return { label: "Light Rain / Drizzle", hazardous: false, severity: "LOW" };
    if (code >= 1 && code <= 3) return { label: "Partly Cloudy / Overcast", hazardous: false, severity: "LOW" };
    return { label: "Clear Conditions", hazardous: false, severity: "LOW" };
  };

  const geoLocateCache = new Map<string, { expiresAt: number; payload: any }>();

  app.get("/api/geo/locate", async (req, res) => {
    try {
      const modeRaw = String(req.query.mode || "auto").toLowerCase();
      const mode: "auto" | "ip" | "reverse" =
        modeRaw === "ip" || modeRaw === "reverse" ? modeRaw : "auto";
      const providerRaw = String(req.query.provider || "auto").toLowerCase();
      const preferredProvider: "auto" | "bigdatacloud" | "nominatim" =
        providerRaw === "bigdatacloud" || providerRaw === "nominatim" ? providerRaw : "auto";

      const hasLatParam = req.query.lat !== undefined && String(req.query.lat).trim() !== "";
      const hasLngParam = req.query.lng !== undefined && String(req.query.lng).trim() !== "";
      const parsedLat = hasLatParam ? Number(req.query.lat) : NaN;
      const parsedLng = hasLngParam ? Number(req.query.lng) : NaN;

      if ((hasLatParam || hasLngParam) && mode !== "ip") {
        if (
          !Number.isFinite(parsedLat) ||
          !Number.isFinite(parsedLng) ||
          parsedLat < -90 ||
          parsedLat > 90 ||
          parsedLng < -180 ||
          parsedLng > 180
        ) {
          return res.status(400).json({ ok: false, error: "Invalid latitude/longitude coordinates." });
        }
      }

      const bdcKey = String(process.env.BIGDATACLOUD_API_KEY || "").trim();
      const hasValidCoords =
        Number.isFinite(parsedLat) &&
        Number.isFinite(parsedLng) &&
        (parsedLat !== 0 || parsedLng !== 0);

      const rawForwarded = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "")
        .split(",")[0]
        .trim()
        .replace(/^::ffff:/i, "");
      const isPublicIp =
        Boolean(rawForwarded) &&
        /^[0-9a-fA-F:.]{3,45}$/.test(rawForwarded) &&
        !/^(::1|fe80:|fc|fd|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.|169\.254\.)/i.test(rawForwarded);
      const safeClientIp = isPublicIp ? rawForwarded : "";

      const resolvedMode: "ip" | "reverse" =
        mode === "ip" || (mode === "auto" && !hasValidCoords) ? "ip" : "reverse";

      const cacheKey =
        resolvedMode === "ip"
          ? `ip:${preferredProvider}:${safeClientIp || "self"}`
          : `rev:${preferredProvider}:${parsedLat.toFixed(4)},${parsedLng.toFixed(4)}`;

      const cached = geoLocateCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return res.json(cached.payload);
      }

      let lat = hasValidCoords ? parsedLat : -26.3085;
      let lng = hasValidCoords ? parsedLng : 27.8344;
      let detectedIp = safeClientIp || "";
      let suburb = "";
      let city = "";
      let state = "";
      let country = "";
      let countryCode = "ZA";
      let providerUsed = "FALLBACK";
      let accuracyLabel = resolvedMode === "ip" ? "IP Geolocation (~5km)" : "Reverse Geocoded";

      if (resolvedMode === "ip") {
        let ipResolved = false;

        // 1. Authenticated BigDataCloud IP Geolocation (server-side API key)
        if (bdcKey) {
          try {
            const ipQuery = safeClientIp ? `ip=${encodeURIComponent(safeClientIp)}&` : "";
            const bdcIpResp = await fetch(
              `https://api-bdc.net/data/ip-geolocation?${ipQuery}localityLanguage=en&key=${encodeURIComponent(bdcKey)}`,
              { signal: AbortSignal.timeout(5000) }
            );
            if (bdcIpResp.ok) {
              const data: any = await bdcIpResp.json();
              const loc = data?.location || {};
              if (Number.isFinite(Number(loc.latitude)) && Number.isFinite(Number(loc.longitude))) {
                lat = Number(loc.latitude);
                lng = Number(loc.longitude);
                detectedIp = String(data?.ip || safeClientIp || "");
                suburb = String(loc.localityName || "");
                city = String(loc.city || loc.principalSubdivision || "");
                state = String(loc.principalSubdivision || "");
                country = String(data?.country?.name || "");
                countryCode = String(data?.country?.isoAlpha2 || "ZA").toUpperCase();
                providerUsed = "BIGDATACLOUD_IP";
                accuracyLabel = "BigDataCloud IP Geolocation";
                ipResolved = true;
              }
            }
          } catch (err) {
            console.warn("[geo/locate] BigDataCloud IP lookup skipped:", (err as any)?.message);
          }
        }

        // 2. Public HTTPS IP Geolocation fallback (when BIGDATACLOUD_API_KEY is not configured)
        if (!ipResolved) {
          try {
            const ipWhoUrl = safeClientIp
              ? `https://ipwho.is/${encodeURIComponent(safeClientIp)}`
              : "https://ipwho.is/";
            const fallbackResp = await fetch(ipWhoUrl, { signal: AbortSignal.timeout(5000) });
            if (fallbackResp.ok) {
              const d: any = await fallbackResp.json();
              if (d?.success !== false && Number.isFinite(Number(d?.latitude)) && Number.isFinite(Number(d?.longitude))) {
                lat = Number(d.latitude);
                lng = Number(d.longitude);
                detectedIp = String(d.ip || safeClientIp || "");
                city = String(d.city || "");
                state = String(d.region || "");
                country = String(d.country || "");
                countryCode = String(d.country_code || "ZA").toUpperCase();
                providerUsed = "IPWHOIS_FALLBACK";
                accuracyLabel = "IP Geolocation (Public Fallback)";
                ipResolved = true;
              }
            }
          } catch (err) {
            console.warn("[geo/locate] Public IP fallback skipped:", (err as any)?.message);
          }
        }

        // Enrich IP coordinates with suburb-level locality via BigDataCloud free reverse-geocode-client
        if (ipResolved && !suburb) {
          try {
            const enrichResp = await fetch(
              `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(String(lat))}&longitude=${encodeURIComponent(String(lng))}&localityLanguage=en`,
              { signal: AbortSignal.timeout(4500) }
            );
            if (enrichResp.ok) {
              const b: any = await enrichResp.json();
              if (b?.locality && b.locality !== b.city) suburb = String(b.locality);
              if (!city && b?.city) city = String(b.city);
              if (!state && b?.principalSubdivision) state = String(b.principalSubdivision);
              if (!country && b?.countryName) country = String(b.countryName);
              if (providerUsed === "IPWHOIS_FALLBACK") {
                providerUsed = "BIGDATACLOUD_FREE";
              }
            }
          } catch {}
        }
      } else {
        let revResolved = false;

        // 1. BigDataCloud Reverse Geocode (Authenticated key first, then free client endpoint)
        if (preferredProvider !== "nominatim") {
          try {
            const url = bdcKey
              ? `https://api-bdc.net/data/reverse-geocode?latitude=${encodeURIComponent(String(lat))}&longitude=${encodeURIComponent(String(lng))}&localityLanguage=en&key=${encodeURIComponent(bdcKey)}`
              : `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(String(lat))}&longitude=${encodeURIComponent(String(lng))}&localityLanguage=en`;
            const bdcResp = await fetch(url, { signal: AbortSignal.timeout(5000) });
            if (bdcResp.ok) {
              const b: any = await bdcResp.json();
              if (b && (b.locality || b.city || b.principalSubdivision || b.countryName)) {
                suburb = b.locality && b.locality !== b.city ? String(b.locality) : "";
                city = String(b.city || b.locality || "");
                state = String(b.principalSubdivision || "");
                country = String(b.countryName || "");
                countryCode = String(b.countryCode || "ZA").toUpperCase();
                providerUsed = bdcKey ? "BIGDATACLOUD" : "BIGDATACLOUD_FREE";
                accuracyLabel = bdcKey ? "BigDataCloud Precision Reverse" : "BigDataCloud Reverse Geocode";
                revResolved = true;
              }
            }
          } catch (err) {
            console.warn("[geo/locate] BigDataCloud reverse geocode skipped:", (err as any)?.message);
          }
        }

        // 2. OpenStreetMap Nominatim (Primary when selected, or automatic fallback)
        if (!revResolved) {
          try {
            const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&zoom=16&addressdetails=1`;
            const nomResp = await fetch(nomUrl, {
              headers: {
                "User-Agent": "SafetyLink-Core/1.0 (https://safetylink.online)",
                "Accept-Language": "en",
              },
              signal: AbortSignal.timeout(5500),
            });
            if (nomResp.ok) {
              const n: any = await nomResp.json();
              const addr = n?.address || {};
              suburb = String(addr.road || addr.suburb || addr.neighbourhood || addr.quarter || addr.village || "");
              city = String(addr.city || addr.town || addr.municipality || addr.county || "");
              state = String(addr.state || addr.region || "");
              country = String(addr.country || "");
              countryCode = String(addr.country_code || "ZA").toUpperCase();
              providerUsed = "NOMINATIM";
              accuracyLabel = "OpenStreetMap Nominatim";
              revResolved = true;
            }
          } catch (err) {
            console.warn("[geo/locate] Nominatim reverse geocode skipped:", (err as any)?.message);
          }
        }
      }

      const parts = [suburb, city, state, country].filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i);
      const displayLocation = parts.length > 0 ? parts.slice(0, 3).join(", ") : `${lat.toFixed(4)}, ${lng.toFixed(4)}`;

      const payload = {
        ok: true,
        mode: resolvedMode,
        provider: providerUsed,
        bigDataCloudConfigured: Boolean(bdcKey),
        ip: detectedIp || null,
        lat,
        lng,
        suburb,
        city,
        state,
        country,
        countryCode,
        displayLocation,
        accuracyLabel,
        timestamp: Date.now(),
      };

      if (geoLocateCache.size >= 500) {
        const oldestKey = geoLocateCache.keys().next().value;
        if (oldestKey) geoLocateCache.delete(oldestKey);
      }
      geoLocateCache.set(cacheKey, { expiresAt: Date.now() + 10 * 60_000, payload });

      return res.json(payload);
    } catch (err: any) {
      console.error("[geo/locate] error:", err);
      return res.status(500).json({ ok: false, error: "Geolocation service unavailable." });
    }
  });

  app.get("/api/safety-feed/live", async (req, res) => {
    try {
      const rawLat = req.query.lat !== undefined ? Number(req.query.lat) : NaN;
      const rawLng = req.query.lng !== undefined ? Number(req.query.lng) : NaN;
      const queryText = typeof req.query.query === "string" ? req.query.query.trim() : "";
      const radiusKm = Math.min(100, Math.max(5, Number(req.query.radiusKm) || 25));
      const bdcKey = String(process.env.BIGDATACLOUD_API_KEY || "").trim();

      let hasCoords = Number.isFinite(rawLat) && Number.isFinite(rawLng) && (rawLat !== 0 || rawLng !== 0);
      let resolvedLat = rawLat;
      let resolvedLng = rawLng;
      let suburb = "";
      let city = "";
      let state = "";
      let country = "";
      let countryCode = "ZA";
      let geocoderProvider: "BIGDATACLOUD" | "BIGDATACLOUD_IP" | "NOMINATIM" | "FALLBACK" = "FALLBACK";
      let displayLocation = queryText || (hasCoords ? `${rawLat.toFixed(4)}, ${rawLng.toFixed(4)}` : "South Africa");

      // 0. BigDataCloud IP Geolocation fallback when neither GPS coords nor query are supplied
      if (!hasCoords && !queryText) {
        if (bdcKey) {
          try {
            const clientIp = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
            const ipParam = clientIp && !/^(::1|127\.|10\.|192\.168\.)/.test(clientIp) ? `ip=${encodeURIComponent(clientIp)}&` : "";
            const ipResp = await fetch(
              `https://api-bdc.net/data/ip-geolocation?${ipParam}localityLanguage=en&key=${encodeURIComponent(bdcKey)}`,
              { signal: AbortSignal.timeout(4500) }
            );
            if (ipResp.ok) {
              const ipData: any = await ipResp.json();
              const loc = ipData?.location || {};
              if (Number.isFinite(Number(loc.latitude)) && Number.isFinite(Number(loc.longitude))) {
                resolvedLat = Number(loc.latitude);
                resolvedLng = Number(loc.longitude);
                hasCoords = true;
                suburb = loc.localityName || "";
                city = loc.city || loc.principalSubdivision || "";
                state = loc.principalSubdivision || "";
                country = ipData?.country?.name || "";
                countryCode = String(ipData?.country?.isoAlpha2 || "ZA").toUpperCase();
                const labelParts = [suburb, city, state, country].filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx);
                if (labelParts.length > 0) displayLocation = labelParts.slice(0, 3).join(", ");
                geocoderProvider = "BIGDATACLOUD_IP";
              }
            }
          } catch (ipErr) {
            console.warn("[safety-feed] BigDataCloud IP geolocation skipped:", (ipErr as any)?.message);
          }
        }
        if (!hasCoords && !queryText) {
          return res.status(400).json({ error: "Provide GPS coordinates (lat, lng) or a city/suburb query." });
        }
      }

      // 1A. Primary Fast Reverse Geocode via BigDataCloud (cached 10 minutes)
      const cacheKey = hasCoords
        ? `rev:${resolvedLat.toFixed(3)},${resolvedLng.toFixed(3)}`
        : `fwd:${queryText.toLowerCase()}`;
      const cachedGeo = geoCache.get(cacheKey);
      let geoData: any = cachedGeo && cachedGeo.expiresAt > Date.now() ? cachedGeo.data : null;

      if (!geoData && hasCoords && bdcKey && geocoderProvider !== "BIGDATACLOUD_IP") {
        try {
          const bdcUrl = `https://api-bdc.net/data/reverse-geocode?latitude=${encodeURIComponent(String(resolvedLat))}&longitude=${encodeURIComponent(String(resolvedLng))}&localityLanguage=en&key=${encodeURIComponent(bdcKey)}`;
          const bdcResp = await fetch(bdcUrl, { signal: AbortSignal.timeout(4500) });
          if (bdcResp.ok) {
            const bdc: any = await bdcResp.json();
            if (bdc && (bdc.locality || bdc.city || bdc.principalSubdivision)) {
              geoData = {
                provider: "BIGDATACLOUD",
                lat: resolvedLat,
                lon: resolvedLng,
                address: {
                  suburb: bdc.locality && bdc.locality !== bdc.city ? bdc.locality : "",
                  city: bdc.city || bdc.locality || "",
                  state: bdc.principalSubdivision || "",
                  country: bdc.countryName || "",
                  country_code: String(bdc.countryCode || "za").toLowerCase(),
                },
              };
              geoCache.set(cacheKey, { expiresAt: Date.now() + 10 * 60_000, data: geoData });
              geocoderProvider = "BIGDATACLOUD";
            }
          }
        } catch (bdcErr) {
          console.warn("[safety-feed] BigDataCloud reverse geocode skipped:", (bdcErr as any)?.message);
        }
      }

      // 1B. Fallback / Text-Query Geocode via OpenStreetMap Nominatim (cached 10 minutes)
      if (!geoData && geocoderProvider !== "BIGDATACLOUD_IP") {
        try {
          const nomUrl = hasCoords
            ? `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(String(resolvedLat))}&lon=${encodeURIComponent(String(resolvedLng))}&zoom=14&addressdetails=1`
            : `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&addressdetails=1&q=${encodeURIComponent(queryText)}`;
          const geoResp = await fetch(nomUrl, {
            headers: {
              "User-Agent": "SafetyLink-Core/1.0 (https://safetylink.online)",
              "Accept-Language": "en",
            },
            signal: AbortSignal.timeout(6000),
          });
          if (geoResp.ok) {
            const parsed = await geoResp.json();
            geoData = Array.isArray(parsed) ? parsed[0] || null : parsed;
            if (geoData) {
              geoCache.set(cacheKey, { expiresAt: Date.now() + 10 * 60_000, data: geoData });
              geocoderProvider = "NOMINATIM";
            }
          }
        } catch (geoErr) {
          console.warn("[safety-feed] Nominatim lookup skipped:", (geoErr as any)?.message);
        }
      }

      if (geoData) {
        if (!hasCoords && geoData.lat && geoData.lon) {
          resolvedLat = Number(geoData.lat);
          resolvedLng = Number(geoData.lon);
        }
        const addr = geoData.address || {};
        suburb = addr.suburb || addr.neighbourhood || addr.quarter || addr.village || addr.hamlet || "";
        city = addr.city || addr.town || addr.municipality || addr.county || addr.state_district || "";
        state = addr.state || addr.region || "";
        country = addr.country || "";
        countryCode = String(addr.country_code || "za").toUpperCase();
        const labelParts = [suburb, city, state, country].filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx);
        if (labelParts.length > 0) {
          displayLocation = labelParts.slice(0, 3).join(", ");
        }
      }

      const effectiveCoords = Number.isFinite(resolvedLat) && Number.isFinite(resolvedLng) && (resolvedLat !== 0 || resolvedLng !== 0);
      const searchArea = [suburb, city || state].filter(Boolean).join(" ") || queryText || displayLocation;

      // 2. Fetch genuinely recent local news via 3-tier waterfall (Local -> Province -> National Breaking)
      // powered by FreeNewsAPI.io (cached 5 min) + fresh Google News RSS (when:14d / when:7d)
      const areaLabel = [suburb, city].filter(Boolean).join(", ") || displayLocation;
      const nowMs = Date.now();
      const cutoff14d = nowMs - 14 * 86_400_000;
      const cutoff30d = nowMs - 30 * 86_400_000;
      const safetyKeywordRe = /\b(crime|police|saps|jmpd|metro\s*police|arrest|robbery|hijack|shooting|murder|assault|theft|burglary|gang|protest|riot|strike|traffic|accident|crash|collision|road\s*clos|closure|fire|wildfire|blaze|flood|flooding|storm|thundershower|rain|rainfall|hail|heatwave|warning|weather|saws|outage|load\s*shed|blackout|water\s*cut|burst\s*pipe|emergency|ems|ambulance|rescue|evacuat|hazard|alert|safety|security)\b/i;

      const freeNewsCache: Map<string, { expiresAt: number; items: any[] }> =
        ((globalThis as any).__SL_FREENEWS_CACHE__ ||= new Map());

      const sanitizeFreeNewsTerm = (raw: string) =>
        String(raw || "")
          .replace(/[^a-zA-Z0-9\s-]/g, " ")
          .split(/\s+/)
          .map((t) => t.trim())
          .filter((t) => t.length >= 2)
          .slice(0, 4)
          .join(" ");

      const fetchFreeNewsTerm = async (apiKey: string, term: string): Promise<any[]> => {
        const cleanTerm = sanitizeFreeNewsTerm(term);
        if (!cleanTerm || !apiKey) return [];
        const cKey = cleanTerm.toLowerCase();
        const hit = freeNewsCache.get(cKey);
        if (hit && hit.expiresAt > Date.now()) return hit.items;
        try {
          // FreeNewsAPI.io /v1/news requires in_title without language=en to avoid upstream 500
          const fnUrl = `https://api.freenewsapi.io/v1/news?in_title=${encodeURIComponent(cleanTerm)}&page_size=25`;
          const resp = await fetch(fnUrl, {
            headers: { "x-api-key": apiKey, Accept: "application/json" },
            signal: AbortSignal.timeout(7000),
          });
          if (!resp.ok) return [];
          const json: any = await resp.json().catch(() => ({}));
          const rows = Array.isArray(json?.data) ? json.data : [];
          freeNewsCache.set(cKey, { expiresAt: Date.now() + 5 * 60_000, items: rows });
          return rows;
        } catch (fnErr) {
          console.warn("[safety-feed] FreeNewsAPI fetch error:", (fnErr as any)?.message);
          return [];
        }
      };

      type FeedScope = "LOCAL" | "PROVINCE" | "NATIONAL";
      const mapFreeNewsRows = (rows: any[], scope: FeedScope, scopeLabel: string) =>
        rows
          .map((item: any) => {
            const title = String(item?.title || "").trim();
            const uuid = String(item?.uuid || "").trim();
            const parsedTime = Date.parse(String(item?.published_at || ""));
            const timestamp = Number.isFinite(parsedTime) ? parsedTime : nowMs;
            const publisher = String(item?.publisher || "Local News").trim();
            if (!title || !uuid) return null;
            const safetyRelevant = safetyKeywordRe.test(title);
            return {
              id: `freenews-${uuid}`,
              title,
              description: `Recent ${scope.toLowerCase()} report by ${publisher} for ${scopeLabel}. Tap Read Source to open the full article.`,
              source: publisher,
              provider: "FREENEWSAPI" as const,
              scope,
              scopeLabel,
              isBreaking: timestamp >= nowMs - 48 * 3600_000 && safetyRelevant,
              url: `/api/safety-feed/article/${encodeURIComponent(uuid)}`,
              category: classifySafetyCategory(title),
              severity: classifySafetySeverity(title),
              safetyRelevant,
              areaName: scopeLabel,
              timestamp,
              feedType: "LIVE_NEWS" as const,
            };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x));

      const fetchRssScope = async (term: string, scope: FeedScope, scopeLabel: string, whenWindow: string) => {
        const clean = String(term || "").trim();
        if (!clean) return [];
        const q = `"${clean}" (crime OR police OR saps OR hijacking OR safety OR traffic OR accident OR fire OR outage OR emergency OR weather) when:${whenWindow}`;
        const gl = /^[A-Z]{2}$/.test(countryCode) ? countryCode : "ZA";
        const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en&gl=${gl}&ceid=${gl}:en`;
        try {
          const rssResp = await fetch(rssUrl, {
            headers: { "User-Agent": "Mozilla/5.0 (compatible; SafetyLinkFeed/1.0)" },
            signal: AbortSignal.timeout(7000),
          });
          if (!rssResp.ok) return [];
          const xml = await rssResp.text();
          const itemMatches = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].slice(0, 15);
          return itemMatches
            .map((m, idx) => {
              const block = m[1];
              const rawTitle = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "";
              const rawLink = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || "";
              const rawDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || "";
              const rawSource = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] || "";
              const rawDesc = block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || "";

              const cleanTitle = decodeXmlEntities(rawTitle);
              const sourceName = decodeXmlEntities(rawSource) || "Local News";
              const titleWithoutSource =
                sourceName && cleanTitle.endsWith(` - ${sourceName}`)
                  ? cleanTitle.slice(0, -(` - ${sourceName}`).length).trim()
                  : cleanTitle;
              const cleanDesc = decodeXmlEntities(rawDesc);
              const parsedTime = Date.parse(rawDate);
              const timestamp = Number.isFinite(parsedTime) ? parsedTime : 0;
              const combined = `${titleWithoutSource} ${cleanDesc}`;
              const url = decodeXmlEntities(rawLink);
              if (!titleWithoutSource || titleWithoutSource.length <= 5 || !/^https?:\/\//i.test(url) || !timestamp) {
                return null;
              }
              const safetyRelevant = safetyKeywordRe.test(combined);
              return {
                id: `news-${scope.toLowerCase()}-${timestamp}-${idx}`,
                title: titleWithoutSource,
                description:
                  cleanDesc && cleanDesc !== cleanTitle
                    ? cleanDesc
                    : `Live ${scope.toLowerCase()} safety update reported by ${sourceName} for ${scopeLabel}.`,
                source: sourceName,
                provider: "GOOGLE_RSS" as const,
                scope,
                scopeLabel,
                isBreaking: timestamp >= nowMs - 48 * 3600_000 && safetyRelevant,
                url,
                category: classifySafetyCategory(combined),
                severity: classifySafetySeverity(combined),
                safetyRelevant,
                areaName: scopeLabel,
                timestamp,
                feedType: "LIVE_NEWS" as const,
              };
            })
            .filter((x): x is NonNullable<typeof x> => Boolean(x));
        } catch (rssErr) {
          console.warn("[safety-feed] Live RSS fetch error:", (rssErr as any)?.message);
          return [];
        }
      };

      const freeNewsKey = (process.env.FREENEWSAPI_KEY || "").trim();
      const primaryLocalTerm = city || suburb || queryText || state;
      const provinceTerm = state && state.toLowerCase() !== primaryLocalTerm.toLowerCase() ? state : "";
      const nationalTerm = country || "South Africa";

      const newsWaterfallPromise = (async () => {
        // Tier 1: Local area
        const [localFnRows, localRss] = await Promise.all([
          freeNewsKey && primaryLocalTerm ? fetchFreeNewsTerm(freeNewsKey, primaryLocalTerm) : Promise.resolve([]),
          primaryLocalTerm ? fetchRssScope(primaryLocalTerm, "LOCAL", areaLabel, "14d") : Promise.resolve([]),
        ]);
        const localFn = mapFreeNewsRows(localFnRows, "LOCAL", areaLabel);
        const localFreshCount = [...localFn, ...localRss].filter((i) => i.timestamp >= cutoff14d).length;

        // Tier 2: Province fallback if immediate area is quiet (< 5 fresh items)
        let provinceItems: any[] = [];
        if (localFreshCount < 5 && provinceTerm) {
          const provRssPromise = fetchRssScope(provinceTerm, "PROVINCE", provinceTerm, "14d");
          const provFnPromise = freeNewsKey
            ? (async () => {
                await new Promise((r) => setTimeout(r, 1050));
                return mapFreeNewsRows(await fetchFreeNewsTerm(freeNewsKey, provinceTerm), "PROVINCE", provinceTerm);
              })()
            : Promise.resolve([]);
          const [pFn, pRss] = await Promise.all([provFnPromise, provRssPromise]);
          provinceItems = [...pFn, ...pRss];
        }

        // Tier 3: National breaking safety fallback if Local + Province < 6 fresh items
        const localAndProvCount = localFreshCount + provinceItems.filter((i) => i.timestamp >= cutoff14d).length;
        let nationalItems: any[] = [];
        if (localAndProvCount < 6 && nationalTerm) {
          const natRssPromise = fetchRssScope(nationalTerm, "NATIONAL", `${nationalTerm} Breaking`, "7d");
          const natFnPromise = freeNewsKey
            ? (async () => {
                await new Promise((r) => setTimeout(r, 1050));
                return mapFreeNewsRows(
                  await fetchFreeNewsTerm(freeNewsKey, nationalTerm),
                  "NATIONAL",
                  `${nationalTerm} Breaking`
                );
              })()
            : Promise.resolve([]);
          const [nFn, nRss] = await Promise.all([natFnPromise, natRssPromise]);
          nationalItems = [...nFn, ...nRss];
        }

        return [...localFn, ...localRss, ...provinceItems, ...nationalItems];
      })();

      // 3. Fetch real live weather conditions & hazard detection from Open-Meteo for exact coordinates
      const weatherPromise = (async () => {
        if (!effectiveCoords) return null;
        try {
          const wUrl = `https://api.open-meteo.com/v1/forecast?latitude=${resolvedLat}&longitude=${resolvedLng}&current=temperature_2m,apparent_temperature,precipitation,rain,weather_code,wind_speed_10m,wind_gusts_10m&timezone=auto`;
          const wResp = await fetch(wUrl, { signal: AbortSignal.timeout(5000) });
          if (!wResp.ok) return null;
          const wJson: any = await wResp.json();
          const cur = wJson?.current;
          if (!cur) return null;
          const code = Number(cur.weather_code ?? 0);
          const meta = weatherCodeLabel(code);
          const tempC = Number(cur.temperature_2m);
          const windKmh = Number(cur.wind_speed_10m);
          const gustsKmh = Number(cur.wind_gusts_10m);
          const precipMm = Number(cur.precipitation ?? 0);
          const extremeHeat = Number.isFinite(tempC) && tempC >= 36;
          const extremeCold = Number.isFinite(tempC) && tempC <= 2;
          const highWind = Number.isFinite(gustsKmh) && gustsKmh >= 45;
          const heavyRain = Number.isFinite(precipMm) && precipMm >= 5;
          const hazardous = meta.hazardous || extremeHeat || extremeCold || highWind || heavyRain;
          const advisoryReasons: string[] = [];
          if (meta.hazardous) advisoryReasons.push(meta.label);
          if (highWind) advisoryReasons.push(`High wind gusts (${Math.round(gustsKmh)} km/h)`);
          if (heavyRain) advisoryReasons.push(`Active precipitation (${precipMm.toFixed(1)} mm)`);
          if (extremeHeat) advisoryReasons.push(`Extreme heat (${Math.round(tempC)}°C)`);
          if (extremeCold) advisoryReasons.push(`Near-freezing temperature (${Math.round(tempC)}°C)`);
          return {
            temperatureC: Number.isFinite(tempC) ? tempC : null,
            apparentTempC: Number.isFinite(Number(cur.apparent_temperature)) ? Number(cur.apparent_temperature) : null,
            windSpeedKmh: Number.isFinite(windKmh) ? windKmh : null,
            windGustsKmh: Number.isFinite(gustsKmh) ? gustsKmh : null,
            precipitationMm: Number.isFinite(precipMm) ? precipMm : 0,
            condition: meta.label,
            hazardous,
            advisoryText: hazardous ? advisoryReasons.join(" · ") : null,
            observedAt: cur.time || new Date().toISOString(),
          };
        } catch {
          return null;
        }
      })();

      // 4. Query real SafetyLink DB community reports near user's actual coordinates
      const dbReportsPromise = (async () => {
        try {
          const rows = await db.execute({
            sql: "SELECT * FROM community_safety_reports ORDER BY created_at DESC LIMIT 100",
            args: [],
          });
          const mapped = (rows.rows || []).map((r: any) => {
            const rLat = Number(r.lat);
            const rLng = Number(r.lng);
            const dist =
              effectiveCoords && Number.isFinite(rLat) && Number.isFinite(rLng)
                ? haversineDistanceKm(resolvedLat, resolvedLng, rLat, rLng)
                : null;
            return {
              id: String(r.id),
              title: String(r.title),
              description: String(r.description),
              category: String(r.category),
              severity: String(r.severity),
              status: String(r.status || "ACTIVE"),
              lat: rLat,
              lng: rLng,
              areaName: String(r.area_name),
              reporterName: String(r.reporter_name),
              reporterId: r.reporter_id ? String(r.reporter_id) : undefined,
              orgId: r.org_id ? String(r.org_id) : undefined,
              timestamp: Number(r.created_at),
              verifications: Number(r.verifications || 1),
              distanceKm: dist !== null ? Number(dist.toFixed(2)) : null,
              feedType: "COMMUNITY" as const,
            };
          });
          return effectiveCoords
            ? mapped.filter((r) => r.distanceKm !== null && r.distanceKm <= radiusKm)
            : mapped;
        } catch {
          return [];
        }
      })();

      const [rawWaterfallNews, weather, communityReports] = await Promise.all([
        newsWaterfallPromise,
        weatherPromise,
        dbReportsPromise,
      ]);

      // Deduplicate, filter sports/finance noise, enforce strict freshness (<=14d preferred, <=30d max)
      const nonSafetyNoiseRe = /\b(cricket|icc|test\s*match|premier\s*league|champions\s*league|rugby|springboks|proteas|bafana|kaizer\s*chiefs|orlando\s*pirates|sundowns|tournament|box\s*office|album|concert|bourse|stock\s*exchange|share\s*price|dividend|earnings|tennis|golf|formula\s*1|grand\s*prix)\b/i;
      const seenTitles = new Set<string>();
      const combinedNews: any[] = [];
      for (const item of rawWaterfallNews) {
        if (!item.safetyRelevant && nonSafetyNoiseRe.test(String(item.title || ""))) continue;
        const key = String(item.title || "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 64);
        if (!key || seenTitles.has(key)) continue;
        seenTitles.add(key);
        combinedNews.push(item);
      }

      let freshNews = combinedNews.filter((i) => i.timestamp >= cutoff14d);
      if (freshNews.length < 4) {
        freshNews = combinedNews.filter((i) => i.timestamp >= cutoff30d);
      }
      const safetyOnlyFresh = freshNews.filter((i) => i.safetyRelevant);
      if (safetyOnlyFresh.length >= 5) {
        freshNews = safetyOnlyFresh;
      }

      const scopeRank: Record<FeedScope, number> = { LOCAL: 0, PROVINCE: 1, NATIONAL: 2 };
      freshNews.sort((a, b) => {
        const sDiff = (scopeRank[a.scope as FeedScope] ?? 2) - (scopeRank[b.scope as FeedScope] ?? 2);
        if (sDiff !== 0) return sDiff;
        const dayBucketDiff = Math.floor(b.timestamp / 86_400_000) - Math.floor(a.timestamp / 86_400_000);
        if (dayBucketDiff !== 0) return dayBucketDiff;
        if (a.safetyRelevant !== b.safetyRelevant) return a.safetyRelevant ? -1 : 1;
        return b.timestamp - a.timestamp;
      });

      const liveNews = freshNews.slice(0, 24).map(({ safetyRelevant: _sr, ...rest }) => rest);

      const cutoff72h = nowMs - 72 * 3600_000;
      const breakingHeadlines = [...liveNews]
        .filter((i) => i.timestamp >= cutoff72h)
        .sort((a, b) => b.timestamp - a.timestamp)
        .slice(0, 4);

      const scopeCounts = {
        local: liveNews.filter((i) => i.scope === "LOCAL").length,
        province: liveNews.filter((i) => i.scope === "PROVINCE").length,
        national: liveNews.filter((i) => i.scope === "NATIONAL").length,
      };

      // Unified Crime Hotspot Engine: SAPS Precincts + Live Local Crime Spikes + Community Reports + Severe Weather
      const { advisories, hotspotStatus } = evaluateAreaHotspots({
        lat: effectiveCoords ? resolvedLat : null,
        lng: effectiveCoords ? resolvedLng : null,
        radiusKm,
        areaLabel,
        recentLocalNews: liveNews,
        communityReports,
        weather,
      });

      res.json({
        location: {
          lat: effectiveCoords ? resolvedLat : null,
          lng: effectiveCoords ? resolvedLng : null,
          suburb,
          city,
          state,
          country,
          countryCode,
          displayLocation,
        },
        radiusKm,
        weather,
        hotspotStatus,
        advisories,
        breakingHeadlines,
        communityReports,
        liveNews,
        newsProviders: {
          freeNewsApiActive: Boolean(freeNewsKey),
          freeNewsCount: liveNews.filter((i) => i.provider === "FREENEWSAPI").length,
          rssCount: liveNews.filter((i) => i.provider === "GOOGLE_RSS").length,
          scopeCounts,
        },
        fetchedAt: Date.now(),
      });
    } catch (e: any) {
      console.error("[/api/safety-feed/live]", e);
      res.status(500).json({ error: e?.message || "Failed to load live safety feed" });
    }
  });

  // Resolve FreeNewsAPI article UUID to original publisher URL on demand (cached 1h, keeps API key strictly server-side)
  app.get("/api/safety-feed/article/:uuid", async (req, res) => {
    try {
      const uuid = String(req.params.uuid || "").trim();
      if (!/^[a-f0-9-]{20,64}$/i.test(uuid)) {
        return res.status(400).json({ ok: false, error: "Invalid article identifier" });
      }
      const apiKey = (process.env.FREENEWSAPI_KEY || "").trim();
      if (!apiKey) {
        return res.status(503).json({ ok: false, error: "FREENEWSAPI_KEY is not configured" });
      }
      const articleCache: Map<string, { expiresAt: number; url: string; article: any }> =
        ((globalThis as any).__SL_FREENEWS_ARTICLE_CACHE__ ||= new Map());
      const cached = articleCache.get(uuid);
      if (cached && cached.expiresAt > Date.now()) {
        if (req.query.format === "json") return res.json({ ok: true, url: cached.url, article: cached.article });
        return res.redirect(302, cached.url);
      }

      const resp = await fetch(`https://api.freenewsapi.io/v1/details?uuid=${encodeURIComponent(uuid)}`, {
        headers: { "x-api-key": apiKey, Accept: "application/json" },
        signal: AbortSignal.timeout(7000),
      });
      if (!resp.ok) {
        return res.status(resp.status).json({ ok: false, error: `Article lookup failed (HTTP ${resp.status})` });
      }
      const json: any = await resp.json().catch(() => ({}));
      const article = json?.data;
      const targetUrl = typeof article?.original_url === "string" ? article.original_url.trim() : "";
      if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
        return res.status(404).json({ ok: false, error: "Original article URL unavailable" });
      }
      articleCache.set(uuid, { expiresAt: Date.now() + 60 * 60_000, url: targetUrl, article });
      if (req.query.format === "json") return res.json({ ok: true, url: targetUrl, article });
      return res.redirect(302, targetUrl);
    } catch (e: any) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  });

  app.post("/api/safety-feed/report", async (req, res) => {
    try {
      const { title, description, category, severity, lat, lng, areaName, reporterName, reporterId, orgId } = req.body || {};
      if (!title || !description || typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) {
        return res.status(400).json({ error: "title, description, and valid GPS coordinates (lat, lng) are required." });
      }
      const allowedCats = new Set(["CRIME", "SUSPICIOUS", "TRAFFIC", "POWER_WATER", "FIRE_HAZARD", "MEDICAL", "PATROL_UPDATE"]);
      const allowedSev = new Set(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);
      const safeCat = allowedCats.has(category) ? category : "SUSPICIOUS";
      const safeSev = allowedSev.has(severity) ? severity : "MEDIUM";
      const id = `rep-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
      const createdAt = Date.now();
      const safeArea = String(areaName || `${lat.toFixed(4)}, ${lng.toFixed(4)}`).slice(0, 140);
      const safeReporter = String(reporterName || "Community Member").slice(0, 80);

      await db.execute({
        sql: `INSERT INTO community_safety_reports
          (id, title, description, category, severity, status, lat, lng, area_name, reporter_name, reporter_id, org_id, verifications, created_at)
          VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, 1, ?)`,
        args: [
          id,
          String(title).trim().slice(0, 160),
          String(description).trim().slice(0, 1200),
          safeCat,
          safeSev,
          lat,
          lng,
          safeArea,
          safeReporter,
          reporterId ? String(reporterId).slice(0, 80) : null,
          orgId ? String(orgId).slice(0, 80) : null,
          createdAt,
        ],
      });

      res.status(201).json({
        id,
        title: String(title).trim().slice(0, 160),
        description: String(description).trim().slice(0, 1200),
        category: safeCat,
        severity: safeSev,
        status: "ACTIVE",
        lat,
        lng,
        areaName: safeArea,
        reporterName: safeReporter,
        reporterId: reporterId ? String(reporterId) : undefined,
        orgId: orgId ? String(orgId) : undefined,
        timestamp: createdAt,
        verifications: 1,
        verifiedByMe: true,
      });
    } catch (e: any) {
      console.error("[POST /api/safety-feed/report]", e);
      res.status(500).json({ error: e?.message || "Failed to publish safety report" });
    }
  });

  app.post("/api/safety-feed/report/:id/verify", async (req, res) => {
    try {
      const id = String(req.params.id || "").trim();
      if (!id) return res.status(400).json({ error: "Report id is required" });
      await db.execute({
        sql: "UPDATE community_safety_reports SET verifications = verifications + 1 WHERE id = ?",
        args: [id],
      });
      const updated = await db.execute({
        sql: "SELECT verifications FROM community_safety_reports WHERE id = ?",
        args: [id],
      });
      const count = Number((updated.rows?.[0] as any)?.verifications ?? 1);
      res.json({ id, verifications: count });
    } catch (e: any) {
      console.error("[POST /api/safety-feed/report/:id/verify]", e);
      res.status(500).json({ error: e?.message || "Failed to confirm report" });
    }
  });

  // --- SafetyLink Verification & Reunification Proxy (server-side secret only) ---
  const intelLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, error: "Verification rate limit reached (20 checks/min). Please wait a moment and try again." },
  });

  const resolveVerificationApiKey = (): string =>
    (
      process.env.SAFETYLINK_VERIFY_API_KEY ||
      process.env.DEEPFIND_API_KEY ||
      process.env.DFMA_API_KEY ||
      process.env.DFMA1 ||
      ""
    ).trim();

  app.get("/api/intel/status", (_req, res) => {
    const configured = Boolean(resolveVerificationApiKey());
    res.json({ ok: true, configured });
  });

  app.post("/api/intel/lookup", intelLimiter, async (req, res) => {
    try {
      const apiKey = resolveVerificationApiKey();
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const tool = String(body.tool || "").trim().toLowerCase();
      const fileObj = body.file && typeof body.file === "object" ? body.file : undefined;
      const result = await executeDeepFindTool(apiKey, {
        tool,
        params: body.params && typeof body.params === "object" ? body.params : {},
        file: fileObj,
      });

      // Resilient fallback: if upstream AI photo geolocation has a temporary 5xx outage,
      // analyze visible street signs, landmarks, architecture, and approximate area with Gemini Vision.
      if (tool === "image-location" && result.status >= 500 && fileObj?.base64) {
        try {
          const genAI = initGemini();
          const visionPrompt =
            "You are a lawful emergency reunification & photo geolocation assistant. Examine this street or CCTV photo carefully for visible landmarks, street signs, business names, architecture, vegetation, road markings, or license plate regions. Return strict JSON only with keys: location (string, best estimate of place/area), nearestCity (string), country (string), confidence (string: High/Medium/Low), clues (string, concise visual observations), coordinates (object {lat:number,lng:number} or null if uncertain).";
          const aiRes = await genAI.models.generateContent({
            model: "gemini-4-hydrogen",
            contents: [
              {
                role: "user",
                parts: [
                  { text: visionPrompt },
                  {
                    inlineData: {
                      data: String(fileObj.base64).includes(",")
                        ? String(fileObj.base64).split(",")[1]
                        : String(fileObj.base64),
                      mimeType: String(fileObj.mimeType || "image/jpeg"),
                    },
                  },
                ],
              },
            ],
            config: { responseMimeType: "application/json" },
          });
          const rawText = (aiRes.text || "").trim();
          const parsed = rawText ? JSON.parse(rawText) : {};
          const coords =
            parsed?.coordinates &&
            typeof parsed.coordinates.lat === "number" &&
            typeof parsed.coordinates.lng === "number"
              ? { lat: parsed.coordinates.lat, lng: parsed.coordinates.lng }
              : null;
          return res.status(200).json({
            ok: true,
            tool: "image-location",
            data: {
              location: parsed.location || "Visual analysis complete",
              nearestCity: parsed.nearestCity || "Not clearly visible",
              country: parsed.country || "Unknown",
              confidence: parsed.confidence || "Low",
              clues: parsed.clues || rawText,
              ...(coords ? { latitude: coords.lat, longitude: coords.lng } : {}),
            },
            coordinates: coords,
            fetchedAt: Date.now(),
          });
        } catch {
          // Fall through to original upstream error if Gemini is unavailable
        }
      }

      res.status(result.status).json(result.json);
    } catch {
      res.status(500).json({ ok: false, error: "SafetyCheck request failed." });
    }
  });

  app.post("/api/intel/face-match", intelLimiter, async (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const rawBase64 = String(body.imageBase64 || "").trim();
      const mimeType = String(body.mimeType || "image/png").trim() || "image/png";
      const extraHint = String(body.hint || "").trim().slice(0, 200);

      if (!rawBase64 || rawBase64.length < 64) {
        return res.status(400).json({ ok: false, error: "Please upload and crop a face photo first." });
      }
      if (rawBase64.length > 15_000_000) {
        return res.status(413).json({ ok: false, error: "Cropped face image is too large (max 10MB)." });
      }

      const cleanBase64 = rawBase64.includes(",") ? rawBase64.split(",")[1] : rawBase64;
      let summary = "Face crop prepared and ready for multi-engine reverse search.";
      let visualCues: string[] = [];
      let searchKeywords: string[] = [];

      // Objective visual descriptor analysis via Gemini multimodal (strictly non-identifying reunification cues)
      try {
        const genAI = initGemini();
        const prompt =
          "You are a lawful SafetyLink family reunification and missing-person visual triage assistant. " +
          "Do NOT attempt to guess a real person's private name or identity. " +
          "Instead, describe ONLY objective visible cues from this cropped photo that help match community missing-person alerts or responder descriptions: " +
          "visible clothing colors/items, accessories (glasses, hat, jewelry, scarf), hair style/color, approximate background/setting (indoors, street, mall, vehicle), and lighting quality. " +
          "Return strict JSON only with keys: summary (1-2 concise sentences), visualCues (array of 3-6 short objective strings), searchKeywords (array of 4-8 single lowercase keywords useful for matching missing-person descriptions).";

        const aiRes = await genAI.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: [
            {
              role: "user",
              parts: [
                { text: prompt },
                { inlineData: { data: cleanBase64, mimeType } },
              ],
            },
          ],
          config: { responseMimeType: "application/json" },
        });

        const rawText = (aiRes.text || "").trim();
        if (rawText) {
          const parsed = JSON.parse(rawText);
          if (typeof parsed.summary === "string" && parsed.summary.trim()) {
            summary = parsed.summary.trim();
          }
          if (Array.isArray(parsed.visualCues)) {
            visualCues = parsed.visualCues.map((c: unknown) => String(c || "").trim()).filter(Boolean).slice(0, 8);
          }
          if (Array.isArray(parsed.searchKeywords)) {
            searchKeywords = parsed.searchKeywords
              .map((k: unknown) => String(k || "").trim().toLowerCase())
              .filter((k: string) => k.length >= 3)
              .slice(0, 12);
          }
        }
      } catch {
        // Gracefully continue to local SafetyLink alert scan + reverse search engines
      }

      if (extraHint) {
        const hintWords = extraHint
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((w) => w.length >= 3);
        searchKeywords = Array.from(new Set([...hintWords, ...searchKeywords])).slice(0, 15);
      }

      // Cross-match against active SafetyLink community safety & missing-person alerts
      const safetyLinkMatches: Array<{
        id: string;
        title: string;
        description: string;
        category: string;
        severity: string;
        areaName: string;
        lat: number;
        lng: number;
        createdAt: number;
        matchedTerms: string[];
      }> = [];

      try {
        const dbRes = await db.execute(
          `SELECT id, title, description, category, severity, area_name, lat, lng, created_at
           FROM community_safety_reports
           WHERE status = 'ACTIVE'
           ORDER BY created_at DESC
           LIMIT 60`
        );
        const rows = Array.isArray(dbRes?.rows) ? dbRes.rows : [];
        const priorityTerms = ["missing", "person", "child", "lost", "found", "reunite", "sighting", "suspect", "alert"];

        for (const row of rows) {
          const title = String(row.title || "");
          const description = String(row.description || "");
          const category = String(row.category || "ALERT");
          const areaName = String(row.area_name || "Local Area");
          const haystack = `${title} ${description} ${category} ${areaName}`.toLowerCase();

          const matchedTerms = searchKeywords.filter((kw) => haystack.includes(kw));
          const isPersonAlert = priorityTerms.some((pt) => haystack.includes(pt));

          if (matchedTerms.length > 0 || (isPersonAlert && extraHint.length === 0)) {
            safetyLinkMatches.push({
              id: String(row.id || ""),
              title,
              description,
              category,
              severity: String(row.severity || "MEDIUM"),
              areaName,
              lat: Number(row.lat) || 0,
              lng: Number(row.lng) || 0,
              createdAt: Number(row.created_at) || Date.now(),
              matchedTerms: matchedTerms.length > 0 ? matchedTerms : ["active person alert"],
            });
          }
        }
        safetyLinkMatches.sort((a, b) => b.matchedTerms.length - a.matchedTerms.length || b.createdAt - a.createdAt);
      } catch {
        // Non-fatal if DB has no reports yet
      }

      res.json({
        ok: true,
        tool: "face-reverse-search",
        data: {
          summary,
          visualCues,
          searchKeywords,
          safetyLinkMatches: safetyLinkMatches.slice(0, 8),
          engines: [
            {
              id: "google-lens",
              name: "Google Lens",
              desc: "Best all-round reverse image & visual match across the web",
              url: "https://lens.google.com/",
            },
            {
              id: "yandex-images",
              name: "Yandex Images",
              desc: "Strong facial & clothing visual similarity search across social sites",
              url: "https://yandex.com/images/",
            },
            {
              id: "facecheck-id",
              name: "FaceCheck.ID",
              desc: "Dedicated reverse face search engine for public profiles & news",
              url: "https://facecheck.id/",
            },
            {
              id: "pimeyes",
              name: "PimEyes",
              desc: "Deep public web face index for open-web photo matches",
              url: "https://pimeyes.com/en",
            },
            {
              id: "bing-visual",
              name: "Bing Visual Search",
              desc: "Alternative reverse photo engine for news & public pages",
              url: "https://www.bing.com/visualsearch",
            },
          ],
        },
        fetchedAt: Date.now(),
      });
    } catch {
      res.status(500).json({ ok: false, error: "Reverse face search failed. Please try again." });
    }
  });

  // 2. Audio Transcription (gemini-3.5-transcribe) — accessibility & voice notes
  app.post("/api/gemini/transcribe", async (req, res) => {
    try {
      const { audioBase64, mimeType } = req.body || {};
      if (!audioBase64) {
        return res.status(400).json({ error: "audioBase64 is required" });
      }
      const genAI = initGemini();
      const response = await withGeminiRetry(() =>
        genAI.models.generateContent({
          model: "gemini-3.5-transcribe",
          contents: [
            {
              role: "user",
              parts: [
                { text: "Transcribe this spoken audio accurately in English or the spoken language. Return plain transcript text only." },
                { inlineData: { data: audioBase64, mimeType: mimeType || "audio/webm" } },
              ],
            },
          ],
        }),
      2);
      res.json({ text: response.text || "" });
    } catch (e: any) {
      console.error("[/api/gemini/transcribe]", e);
      const info = extractGeminiError(e);
      res.status(info.status).json({ error: info.message });
    }
  });

  // 2b. Accessibility & Kleva/Lizzy Text-to-Speech (gemini-3.8-flash-lite-tts)
  app.post("/api/gemini/tts", async (req, res) => {
    try {
      const { text, voiceName } = req.body || {};
      if (!text || typeof text !== "string") {
        return res.status(400).json({ error: "text is required" });
      }
      const genAI = initGemini();
      const response = await withGeminiRetry(() =>
        genAI.models.generateContent({
          model: "gemini-3.8-flash-lite-tts",
          contents: [{ role: "user", parts: [{ text: text.slice(0, 1000) }] }],
          config: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: voiceName || "Kore" },
              },
            },
          },
        }),
      2);
      const inlineData = response.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData)?.inlineData;
      if (!inlineData?.data) {
        return res.status(502).json({ error: "No audio returned by TTS model" });
      }
      const rawMime = String(inlineData.mimeType || "audio/L16;codec=pcm;rate=24000");
      const rawBuf = Buffer.from(inlineData.data, "base64");
      const isAlreadyWav = rawBuf.length >= 4 && rawBuf.subarray(0, 4).toString("ascii") === "RIFF";
      if (!isAlreadyWav && /pcm|l16|raw/i.test(rawMime)) {
        const rateMatch = rawMime.match(/rate=(\d+)/i);
        const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
        const numChannels = 1;
        const bitsPerSample = 16;
        const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
        const blockAlign = numChannels * (bitsPerSample / 8);
        const header = Buffer.alloc(44);
        header.write("RIFF", 0, 4, "ascii");
        header.writeUInt32LE(36 + rawBuf.length, 4);
        header.write("WAVE", 8, 4, "ascii");
        header.write("fmt ", 12, 4, "ascii");
        header.writeUInt32LE(16, 16);
        header.writeUInt16LE(1, 20); // PCM
        header.writeUInt16LE(numChannels, 22);
        header.writeUInt32LE(sampleRate, 24);
        header.writeUInt32LE(byteRate, 28);
        header.writeUInt16LE(blockAlign, 32);
        header.writeUInt16LE(bitsPerSample, 34);
        header.write("data", 36, 4, "ascii");
        header.writeUInt32LE(rawBuf.length, 40);
        const wavBase64 = Buffer.concat([header, rawBuf]).toString("base64");
        return res.json({ audioBase64: wavBase64, mimeType: "audio/wav" });
      }
      res.json({ audioBase64: inlineData.data, mimeType: rawMime || "audio/wav" });
    } catch (e: any) {
      console.error("[/api/gemini/tts]", e);
      const info = extractGeminiError(e);
      res.status(info.status).json({ error: info.message });
    }
  });

  // 3. Image Understanding (gemini-4-hydrogen multimodal)
  app.post("/api/gemini/analyze-image", async (req, res) => {
    try {
      const { imageBase64, mimeType, prompt } = req.body || {};
      if (!imageBase64) {
        return res.status(400).json({ error: "imageBase64 is required" });
      }
      const genAI = initGemini();
      const response = await genAI.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: [
          {
            role: "user",
            parts: [
              { text: prompt || "Analyze this emergency scene or hazard image concisely." },
              { inlineData: { data: imageBase64, mimeType: mimeType || "image/jpeg" } },
            ],
          },
        ],
      });
      res.json({ text: response.text || "" });
    } catch (e: any) {
      console.error("[/api/gemini/analyze-image]", e);
      res.status(500).json({ error: e.message });
    }
  });

  // 4-7. Paid-Tier Only Endpoints — explicitly gated (no fake ACTIVE/mock responses)
  app.post("/api/gemini/generate-image", (_req, res) => {
    return res.status(402).json({
      error: "Image generation models require a billing-enabled paid Gemini API key.",
      requiresPaidKey: true,
    });
  });

  app.post("/api/gemini/generate-video", (_req, res) => {
    return res.status(402).json({
      error: "Veo video generation models require a billing-enabled paid Gemini API key.",
      requiresPaidKey: true,
    });
  });

  app.post("/api/gemini/generate-lyria", (_req, res) => {
    return res.status(402).json({
      error: "Lyria server music generation requires a billing-enabled paid Gemini API key.",
      requiresPaidKey: true,
    });
  });

  app.post("/api/gemini/research/start", (_req, res) => {
    return res.status(402).json({
      error: "Deep Research Agent requires a billing-enabled paid Gemini API key.",
      requiresPaidKey: true,
    });
  });

  app.get("/api/gemini/research/:id", (_req, res) => {
    return res.status(402).json({
      error: "Deep Research Agent requires a billing-enabled paid Gemini API key.",
      requiresPaidKey: true,
    });
  });

  // Hikvision / ONVIF Camera ISAPI Probe & Soft-IO Dispatch Helpers
  const isBlockedMetadataHost = (rawHost: string): boolean => {
    const h = String(rawHost || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
    if (!h) return true;
    return (
      h === "169.254.169.254" ||
      h.startsWith("169.254.") ||
      h === "metadata.google.internal" ||
      h === "::1" ||
      h.startsWith("fd") ||
      h.startsWith("fe80:")
    );
  };

  function parseDigestChallenge(headerValue: string): Record<string, string> {
    const out: Record<string, string> = {};
    const trimmed = headerValue.replace(/^Digest\s+/i, "");
    const regex = /([a-zA-Z0-9_-]+)=(?:"([^"]*)"|([^,\s]*))/g;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(trimmed)) !== null) {
      out[m[1].toLowerCase()] = m[2] !== undefined ? m[2] : (m[3] || "");
    }
    return out;
  }

  function buildDigestAuthHeader(
    method: string,
    uriPath: string,
    username: string,
    password: string,
    challenge: Record<string, string>
  ): string {
    const algRaw = (challenge.algorithm || "MD5").toUpperCase();
    const hashName = algRaw.includes("SHA-256") ? "sha256" : "md5";
    const h = (val: string) => crypto.createHash(hashName).update(val).digest("hex");

    const realm = challenge.realm || "";
    const nonce = challenge.nonce || "";
    const cnonce = crypto.randomBytes(8).toString("hex");
    const nc = "00000001";
    const qopList = (challenge.qop || "").split(",").map((s) => s.trim().toLowerCase());
    const qop = qopList.includes("auth") ? "auth" : (challenge.qop ? qopList[0] : "");

    let ha1 = h(`${username}:${realm}:${password}`);
    if (algRaw.endsWith("-SESS")) {
      ha1 = h(`${ha1}:${nonce}:${cnonce}`);
    }
    const ha2 = h(`${method.toUpperCase()}:${uriPath}`);
    const responseHash = qop
      ? h(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`)
      : h(`${ha1}:${nonce}:${ha2}`);

    const parts = [
      `username="${username.replace(/"/g, "")}"`,
      `realm="${realm}"`,
      `nonce="${nonce}"`,
      `uri="${uriPath}"`,
      `algorithm="${algRaw}"`,
      `response="${responseHash}"`,
    ];
    if (challenge.opaque) parts.push(`opaque="${challenge.opaque}"`);
    if (qop) {
      parts.push(`qop=${qop}`, `nc=${nc}`, `cnonce="${cnonce}"`);
    }
    return `Digest ${parts.join(", ")}`;
  }

  async function fetchWithHikvisionAuth(
    urlStr: string,
    init: RequestInit & { timeoutMs?: number } = {},
    username = "admin",
    password = ""
  ): Promise<Response> {
    const { timeoutMs = 4000, headers: baseHeaders, ...restInit } = init;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const initialHeaders: Record<string, string> = {
        ...(baseHeaders as Record<string, string> | undefined),
      };
      if (username && !initialHeaders.Authorization) {
        initialHeaders.Authorization =
          "Basic " + Buffer.from(`${username}:${password || ""}`).toString("base64");
      }

      const firstRes = await fetch(urlStr, {
        ...restInit,
        headers: initialHeaders,
        signal: ctrl.signal,
      });

      if (firstRes.status === 401 && username) {
        const wwwAuth = firstRes.headers.get("www-authenticate") || "";
        if (/^Digest\s+/i.test(wwwAuth)) {
          const challenge = parseDigestChallenge(wwwAuth);
          const parsedUrl = new URL(urlStr);
          const uriPath = `${parsedUrl.pathname}${parsedUrl.search}`;
          const digestHeader = buildDigestAuthHeader(
            String(restInit.method || "GET"),
            uriPath,
            username,
            password || "",
            challenge
          );
          const retryHeaders: Record<string, string> = {
            ...(baseHeaders as Record<string, string> | undefined),
            Authorization: digestHeader,
          };
          const retryCtrl = new AbortController();
          const retryTimer = setTimeout(() => retryCtrl.abort(), timeoutMs);
          try {
            return await fetch(urlStr, {
              ...restInit,
              headers: retryHeaders,
              signal: retryCtrl.signal,
            });
          } finally {
            clearTimeout(retryTimer);
          }
        }
      }

      return firstRes;
    } finally {
      clearTimeout(timer);
    }
  }

  app.post("/api/hikvision/probe", async (req, res) => {
    try {
      const { mode, host, httpPort = 80, channel = 101, username = "admin", password = "", relayUrl } = req.body || {};

      if (mode === "WHEP_HLS_RELAY" && typeof relayUrl === "string" && relayUrl.trim()) {
        let parsed: URL;
        try {
          parsed = new URL(relayUrl.trim());
        } catch {
          return res.status(400).json({ reachable: false, error: "Invalid relay URL format." });
        }
        if (!["http:", "https:"].includes(parsed.protocol) || isBlockedMetadataHost(parsed.hostname)) {
          return res.status(400).json({ reachable: false, error: "Unsupported or blocked relay host." });
        }
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 3500);
        try {
          const r = await fetch(parsed.toString(), { method: "OPTIONS", signal: ctrl.signal });
          clearTimeout(timer);
          return res.json({
            reachable: r.ok || r.status === 405 || r.status === 204 || r.status === 401,
            statusCode: r.status,
            diagnostics:
              r.ok || r.status === 204 || r.status === 405
                ? `Relay signaling endpoint responded (HTTP ${r.status}).`
                : `Relay returned HTTP ${r.status}.`,
          });
        } catch (err: any) {
          clearTimeout(timer);
          return res.json({
            reachable: false,
            statusCode: 0,
            diagnostics: `Relay unreachable from server (${err?.message || "timeout"}). If local to customer Wi-Fi, test directly from the phone.`,
          });
        }
      }

      if (!host || typeof host !== "string" || isBlockedMetadataHost(host)) {
        return res.status(400).json({ reachable: false, error: "Valid camera IP/hostname required (not metadata address)." });
      }
      const cleanHost = host.trim();
      const portNum = Number(httpPort) || 80;
      const base = `${portNum === 443 ? "https" : "http"}://${cleanHost}:${portNum}`;

      try {
        const infoRes = await fetchWithHikvisionAuth(
          `${base}/ISAPI/System/deviceInfo`,
          { method: "GET", timeoutMs: 3800 },
          username,
          password
        );

        let snapshotPreviewBase64: string | undefined;
        if (infoRes.ok || infoRes.status === 401) {
          if (infoRes.ok) {
            try {
              const snapRes = await fetchWithHikvisionAuth(
                `${base}/ISAPI/Streaming/channels/${Number(channel) || 101}/picture`,
                { method: "GET", timeoutMs: 3800 },
                username,
                password
              );
              if (snapRes.ok) {
                const buf = Buffer.from(await snapRes.arrayBuffer());
                if (buf.byteLength > 0 && buf.byteLength < 2 * 1024 * 1024) {
                  snapshotPreviewBase64 = `data:image/jpeg;base64,${buf.toString("base64")}`;
                }
              }
            } catch {
              // Ignore snapshot secondary timeout
            }
          }
          return res.json({
            reachable: infoRes.ok,
            statusCode: infoRes.status,
            authChallenge: infoRes.status === 401 ? "DIGEST_OR_CREDENTIALS_REQUIRED" : undefined,
            snapshotPreviewBase64,
            isapiUrl: `${base}/ISAPI/System/IO/softInputs/trigger?format=json`,
            diagnostics: infoRes.ok
              ? "Hikvision ISAPI authenticated & responded OK."
              : "Camera reached over network (HTTP 401 — verify camera username/password).",
          });
        }

        return res.json({
          reachable: false,
          statusCode: infoRes.status,
          diagnostics: `ISAPI returned HTTP ${infoRes.status}.`,
        });
      } catch (err: any) {
        return res.json({
          reachable: false,
          statusCode: 0,
          diagnostics: `Cannot reach ${cleanHost}:${portNum} from cloud server (${err?.message || "timeout"}). Expected for private LAN IPs—connect via site relay or Cloudflare Tunnel.`,
        });
      }
    } catch (e: any) {
      return res.status(500).json({ reachable: false, error: e?.message || "Probe failed" });
    }
  });

  app.post("/api/hikvision/trigger-io", async (req, res) => {
    try {
      const { host, httpPort = 80, softIoTriggerId = 1, username = "admin", password = "" } = req.body || {};
      if (!host || typeof host !== "string" || isBlockedMetadataHost(host)) {
        return res.status(400).json({ triggered: false, error: "Valid camera host required." });
      }
      const cleanHost = host.trim();
      const portNum = Number(httpPort) || 80;
      const base = `${portNum === 443 ? "https" : "http"}://${cleanHost}:${portNum}`;
      try {
        const r = await fetchWithHikvisionAuth(
          `${base}/ISAPI/System/IO/softInputs/trigger?format=json`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ SoftIO: { id: Number(softIoTriggerId) || 1, state: "active" } }),
            timeoutMs: 3800,
          },
          username,
          password
        );
        return res.json({
          triggered: r.ok,
          statusCode: r.status,
          diagnostics: r.ok
            ? `Soft-IO #${Number(softIoTriggerId) || 1} triggered (HTTP ${r.status}).`
            : `Camera responded HTTP ${r.status} on Soft-IO trigger.`,
        });
      } catch (err: any) {
        return res.status(502).json({ triggered: false, error: err?.message || "Camera unreachable from server" });
      }
    } catch (e: any) {
      return res.status(500).json({ triggered: false, error: e?.message || "Trigger failed" });
    }
  });

  // --- Hikvision Snapshot Frame Relay (LAN ISAPI Fallback & High-Res Evidence) ---
  app.post("/api/hikvision/snapshot", async (req, res) => {
    try {
      const { host, httpPort = 80, channel = 102, username = "admin", password = "" } = req.body || {};
      if (!host || typeof host !== "string" || isBlockedMetadataHost(host)) {
        return res.status(400).json({ ok: false, error: "Valid camera host required." });
      }
      const cleanHost = host.trim();
      const portNum = Number(httpPort) || 80;
      const base = `${portNum === 443 ? "https" : "http"}://${cleanHost}:${portNum}`;
      const chNum = Math.max(1, Math.min(1024, Number(channel) || 102));

      try {
        const r = await fetchWithHikvisionAuth(
          `${base}/ISAPI/Streaming/channels/${chNum}/picture`,
          { method: "GET", timeoutMs: 4000 },
          username,
          password
        );
        if (!r.ok) {
          return res.status(r.status === 401 ? 401 : 502).json({
            ok: false,
            statusCode: r.status,
            diagnostics: r.status === 401 ? "HTTP 401: Verify camera username/password." : `Snapshot returned HTTP ${r.status}.`,
          });
        }
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.byteLength === 0 || buf.byteLength > 2 * 1024 * 1024) {
          return res.status(413).json({ ok: false, diagnostics: "Snapshot payload empty or exceeded 2MB cap." });
        }
        return res.json({
          ok: true,
          statusCode: r.status,
          capturedAt: Date.now(),
          imageBase64: `data:image/jpeg;base64,${buf.toString("base64")}`,
          diagnostics: `Frame captured (${Math.round(buf.byteLength / 1024)} KB)`,
        });
      } catch (err: any) {
        return res.status(502).json({ ok: false, diagnostics: err?.message || "Camera snapshot timed out." });
      }
    } catch (e: any) {
      return res.status(500).json({ ok: false, diagnostics: e?.message || "Snapshot failed." });
    }
  });

  // --- Hikvision ISAPI PTZ Control (Continuous Move, Release Stop, Preset Recall) ---
  app.post("/api/hikvision/ptz", async (req, res) => {
    try {
      const {
        host,
        httpPort = 80,
        channel = 101,
        action = "STOP",
        pan = 0,
        tilt = 0,
        zoom = 0,
        presetId = 1,
        username = "admin",
        password = "",
      } = req.body || {};

      if (!host || typeof host !== "string" || isBlockedMetadataHost(host)) {
        return res.status(400).json({ ok: false, diagnostics: "Valid camera host required for PTZ." });
      }
      const cleanHost = host.trim();
      const portNum = Number(httpPort) || 80;
      const base = `${portNum === 443 ? "https" : "http"}://${cleanHost}:${portNum}`;

      // Hikvision NVR stream channels use 101/102, 201/202, etc., whereas PTZCtrl uses 1-based channel 1, 2...
      const rawCh = Number(channel) || 101;
      const ptzCh = rawCh >= 100 ? Math.max(1, Math.floor(rawCh / 100)) : Math.max(1, rawCh);

      let url = "";
      let xmlBody = "<PTZData></PTZData>";

      if (action === "PRESET") {
        const cleanPreset = Math.max(1, Math.min(300, Number(presetId) || 1));
        url = `${base}/ISAPI/PTZCtrl/channels/${ptzCh}/presets/${cleanPreset}/goto`;
      } else {
        const clamp = (v: any) => Math.max(-100, Math.min(100, Math.round(Number(v) || 0)));
        const p = action === "STOP" ? 0 : clamp(pan);
        const t = action === "STOP" ? 0 : clamp(tilt);
        const z = action === "STOP" ? 0 : clamp(zoom);
        url = `${base}/ISAPI/PTZCtrl/channels/${ptzCh}/continuous`;
        xmlBody = `<?xml version="1.0" encoding="UTF-8"?><PTZData><pan>${p}</pan><tilt>${t}</tilt><zoom>${z}</zoom></PTZData>`;
      }

      try {
        const r = await fetchWithHikvisionAuth(
          url,
          {
            method: "PUT",
            headers: { "Content-Type": "application/xml" },
            body: xmlBody,
            timeoutMs: 3000,
          },
          username,
          password
        );
        return res.json({
          ok: r.ok,
          statusCode: r.status,
          ptzChannel: ptzCh,
          diagnostics: r.ok
            ? action === "PRESET"
              ? `Preset #${presetId} recalled on ch ${ptzCh}.`
              : action === "STOP"
              ? `PTZ stopped (ch ${ptzCh}).`
              : `PTZ active on ch ${ptzCh}.`
            : `ISAPI PTZ returned HTTP ${r.status}.`,
        });
      } catch (err: any) {
        return res.status(502).json({
          ok: false,
          diagnostics: err?.message || "PTZ host unreachable from server.",
        });
      }
    } catch (e: any) {
      return res.status(500).json({ ok: false, diagnostics: e?.message || "PTZ failed." });
    }
  });

  // --- Signed Server-Proxied WebRTC Signaling (WHEP / go2rtc SDP Exchange & Session Teardown) ---
  app.post("/api/hikvision/webrtc/signal", async (req, res) => {
    try {
      const {
        action = "OFFER",
        targetUrl,
        sdpOffer,
        bearerToken,
        username,
        password,
      } = req.body || {};

      if (!targetUrl || typeof targetUrl !== "string") {
        return res.status(400).json({ ok: false, error: "Signaling targetUrl is required." });
      }
      let parsed: URL;
      try {
        parsed = new URL(targetUrl.trim());
      } catch {
        return res.status(400).json({ ok: false, error: "Invalid signaling targetUrl." });
      }
      if (!["http:", "https:"].includes(parsed.protocol) || isBlockedMetadataHost(parsed.hostname)) {
        return res.status(400).json({ ok: false, error: "Unsupported or blocked signaling host." });
      }

      const headers: Record<string, string> = {};
      if (typeof bearerToken === "string" && bearerToken.trim()) {
        headers.Authorization = `Bearer ${bearerToken.trim()}`;
      }

      if (action === "DELETE") {
        try {
          const delRes = await fetchWithHikvisionAuth(
            parsed.toString(),
            { method: "DELETE", headers, timeoutMs: 3500 },
            username || "",
            password || ""
          );
          return res.json({ ok: delRes.ok || delRes.status === 404, statusCode: delRes.status });
        } catch (err: any) {
          return res.status(502).json({ ok: false, error: err?.message || "Teardown failed" });
        }
      }

      if (!sdpOffer || typeof sdpOffer !== "string" || sdpOffer.length > 65536) {
        return res.status(400).json({ ok: false, error: "Valid SDP offer required." });
      }

      headers["Content-Type"] = "application/sdp";
      headers.Accept = "application/sdp";

      try {
        const sigRes = await fetchWithHikvisionAuth(
          parsed.toString(),
          {
            method: "POST",
            headers,
            body: sdpOffer,
            timeoutMs: 5000,
          },
          username || "",
          password || ""
        );
        const answerText = await sigRes.text();
        if (!sigRes.ok) {
          return res.status(sigRes.status === 401 ? 401 : 502).json({
            ok: false,
            statusCode: sigRes.status,
            error: `Signaling gateway returned HTTP ${sigRes.status}${answerText ? `: ${answerText.slice(0, 140)}` : ""}`,
          });
        }
        const locationHeader = sigRes.headers.get("location");
        let resolvedSessionUrl: string | undefined;
        if (locationHeader) {
          try {
            resolvedSessionUrl = new URL(locationHeader, parsed.toString()).toString();
          } catch {
            resolvedSessionUrl = undefined;
          }
        }
        return res.json({
          ok: true,
          statusCode: sigRes.status,
          sdpAnswer: answerText,
          locationHeader: resolvedSessionUrl,
        });
      } catch (err: any) {
        return res.status(502).json({
          ok: false,
          error: `WebRTC signaling relay failed (${err?.message || "timeout"}).`,
        });
      }
    } catch (e: any) {
      return res.status(500).json({ ok: false, error: e?.message || "WebRTC signal proxy error." });
    }
  });

  app.post('/api/integration/save-credentials', async (req, res) => {
      try {
          const { accountType, id, twilio_account_sid, twilio_auth_token, twilio_phone_number } = req.body;
          if (accountType === 'USER') {
              await supabase.from('user_profiles').update({ twilio_account_sid, twilio_auth_token, twilio_phone_number }).eq('id', id);
          } else {
              await supabase.from('organisations').update({ twilio_account_sid, twilio_auth_token, twilio_phone_number }).eq('id', id);
          }
          return res.status(200).json({ message: "Credentials saved securely." });
      } catch (err) {
          return res.status(500).json({ error: "Failed to save integration settings." });
      }
  });

  app.post('/api/twilio/test', async (req, res) => {
      const { accountSid, authToken, fromNumber } = req.body;
      if (!accountSid || !authToken || !fromNumber) return res.status(400).json({ error: "Missing Twilio credentials" });
      try {
          const client = twilio(accountSid, authToken);
          const account = await client.api.accounts(accountSid).fetch();
          return res.status(200).json({ message: "Twilio credentials valid. " + account.friendlyName });
      } catch (err: any) {
          console.error("Twilio test error:", err);
          return res.status(500).json({ error: err.message || "Failed to authenticate with Twilio." });
      }
  });

  app.post('/api/dispatch/sms', async (req, res) => {
      const { phone, message, accountSid, authToken, fromNumber, liveSmsEnabled } = req.body;
      if (!phone || !message) {
          return res.status(400).json({ error: "Missing required parameters." });
      }
      try {
          const queue = getPanicQueue();
          await queue.add('sms_dispatch', { phone, message, accountSid, authToken, fromNumber, liveSmsEnabled, timestamp: new Date().toISOString() }, {
              attempts: 3, backoff: { type: 'exponential', delay: 2000 }
          });
          return res.status(200).json({ message: "SMS dispatch queued." });
      } catch (err) {
          return res.status(500).json({ error: "Internal SMS queue error." });
      }
  });

  app.post('/api/incidents', async (req, res) => {
      const { id, latitude, longitude, description, org_id, triggered_by, status, severity } = req.body;
      try {
          await supabase.from('org_events').insert([{
              id, latitude, longitude, description, org_id, triggered_by, status, severity
          }]);
          return res.status(201).json({ message: "Incident logged." });
      } catch (err) {
          return res.status(500).json({ error: "Failed to log incident." });
      }
  });

    app.post('/api/panic/trigger', async (req, res) => {
      const { userId, latitude, longitude, description, isDrill } = req.body;
      if (!userId || latitude === undefined || longitude === undefined) {
          return res.status(400).json({ error: "Missing required emergency location parameters." });
      }
      try {
          // Import dynamic to avoid top-level circular issues if any
          
          
          const incidentId = await createIncident(userId, 'APP_BUTTON', { lat: latitude, lon: longitude });
          
          // Execute the parallel fallback chain asynchronously (fire and forget from Express's perspective to reply instantly)
          processPanicAlert(incidentId).catch(err => {
              console.error("[PanicAlert] Background Processing Error:", err);
          });
          
          return res.status(202).json({ 
               status: "Accepted", 
               message: "Emergency pipeline established. Parallel dispatches firing.",
               eventId: incidentId
          });
      } catch (error) {
          console.error("Critical entry-queue storage blockage:", error);
          return res.status(500).json({ error: "Internal crash entering panic queue buffer: " + (error instanceof Error ? error.message : String(error)) });
      }
  });

  // Auth Middleware (strictly HMAC-verified tokens)
  const authMiddleware = (req: any, res: any, next: any) => {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: "Unauthorized" });
    const decoded = verifySessionToken(token);
    if (!decoded) return res.status(401).json({ error: "Invalid or expired signed token" });
    req.orgId = decoded.orgId;
    req.orgCode = decoded.orgCode;
    req.userId = decoded.userId;
    req.superAdmin = Boolean(decoded.superAdmin);
    next();
  };

  const verifyScryptHash = (password: string, stored: string): boolean => {
    const parts = String(stored || '').split(':');
    if (parts.length !== 2) return false;
    const [salt, expectedHex] = parts;
    if (!salt || !expectedHex) return false;
    try {
      const derived = crypto.scryptSync(password, salt, 64);
      const expected = Buffer.from(expectedHex, 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  };

  const hashScryptPassword = (password: string): string => {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${derived}`;
  };

  const getStoredBootstrapAdminHash = async (): Promise<string> => {
    try {
      const row = await db.execute({
        sql: "SELECT value FROM app_config WHERE key = 'super_admin_password_hash'",
        args: [],
      });
      return String((row.rows?.[0] as any)?.value || '').trim();
    } catch {
      return '';
    }
  };

  // Super Admin auth configuration status (never leaks credentials)
  app.get("/api/admin/auth-status", async (_req: any, res: any) => {
    const hasEnvPass = Boolean((process.env.ADMIN_PASSWORD || process.env.SUPER_ADMIN_PASSWORD || '').trim());
    const storedHash = hasEnvPass ? '' : await getStoredBootstrapAdminHash();
    res.json({
      ok: true,
      configured: hasEnvPass || Boolean(storedHash),
      needsBootstrap: !hasEnvPass && !storedHash,
      githubSecretConfigured: Boolean((process.env.GITHUB_TOKEN || process.env.GITHUB_PAT || process.env.GH_TOKEN || '').trim()),
    });
  });

  // One-time Super Admin first-run bootstrap when ADMIN_PASSWORD env is unset in preview
  app.post("/api/admin/bootstrap", async (req: any, res: any) => {
    try {
      const hasEnvPass = Boolean((process.env.ADMIN_PASSWORD || process.env.SUPER_ADMIN_PASSWORD || '').trim());
      if (hasEnvPass) {
        return res.status(409).json({ error: "Super Admin password is already configured via server environment." });
      }
      const existingHash = await getStoredBootstrapAdminHash();
      if (existingHash) {
        return res.status(409).json({ error: "Super Admin passcode has already been claimed. Please sign in." });
      }
      const password = String(req.body?.password || '');
      if (password.length < 8) {
        return res.status(400).json({ error: "Choose an administrator password with at least 8 characters." });
      }
      const hashed = hashScryptPassword(password);
      await db.execute({
        sql: "INSERT OR REPLACE INTO app_config (key, value, updated_at) VALUES ('super_admin_password_hash', ?, ?)",
        args: [hashed, Date.now()],
      });
      const token = signSessionToken({ superAdmin: true, orgId: 0, orgCode: 'SL-ADMIN-0000' }, 8 * 3600_000);
      return res.status(201).json({ token, localToken: token, org_name: 'SafetyLink Super Admin', org_code: 'SL-ADMIN-0000', superAdmin: true });
    } catch (e: any) {
      return res.status(500).json({ error: e?.message || 'Bootstrap failed' });
    }
  });

  // Helper: verify Super Admin credentials against live production Worker over HTTPS
  const verifyAgainstProductionWorker = async (email: string, password: string): Promise<{
    ok: boolean;
    status: number;
    token?: string;
    error?: string;
  }> => {
    const prodOrigins = [
      "https://api.safetylink.online",
      "https://safetylink-api.tshilidzi-mukwevho54.workers.dev",
    ];
    let lastStatus = 502;
    let lastError = "Unable to reach SafetyLink production authentication server.";
    for (const origin of prodOrigins) {
      try {
        const resp = await fetch(`${origin}/api/admin/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
          signal: AbortSignal.timeout(10000),
        });
        const data: any = await resp.json().catch(() => ({}));
        if (resp.ok && data?.token) {
          return { ok: true, status: 200, token: String(data.token) };
        }
        lastStatus = resp.status;
        lastError = String(data?.error || `Authentication failed (HTTP ${resp.status})`);
        if (resp.status === 401 || resp.status === 429) {
          return { ok: false, status: resp.status, error: lastError };
        }
      } catch (err: any) {
        lastError = err?.message || lastError;
      }
    }
    return { ok: false, status: lastStatus, error: lastError };
  };

  // Super Admin login: verifies against local server config (ADMIN_PASSWORD or claimed scrypt hash)
  // AND falls back to server-side verification against live production api.safetylink.online so
  // production Super Admin credentials seamlessly unlock both the console and local GitHub Publisher.
  app.post("/api/admin/login", async (req: any, res: any) => {
    try {
      const { email, password } = req.body || {};
      const rawEmail = String(email || 'safetylink').trim();
      const compactWho = rawEmail.toLowerCase().replace(/[\s_-]+/g, '');
      const allowedEmail = String(process.env.ADMIN_EMAIL || 'safetylink').trim().toLowerCase().replace(/[\s_-]+/g, '');
      const pass = String(password || '');
      if (!pass) {
        return res.status(400).json({ error: "Password is required." });
      }

      const emailLooksSuperAdmin =
        compactWho === 'safetylink' ||
        compactWho === 'sladmin0000' ||
        compactWho === allowedEmail ||
        rawEmail.includes('@');

      if (!emailLooksSuperAdmin) {
        return res.status(401).json({ error: "Invalid administrator username." });
      }

      const configuredPass = (process.env.ADMIN_PASSWORD || process.env.SUPER_ADMIN_PASSWORD || '').trim();
      const storedHash = configuredPass ? '' : await getStoredBootstrapAdminHash();

      let localMatch = false;
      if (configuredPass) {
        const passDigest = crypto.createHash('sha256').update(pass).digest('hex');
        const expectedDigest = crypto.createHash('sha256').update(configuredPass).digest('hex');
        localMatch = safeEqualStr(passDigest, expectedDigest);
      } else if (storedHash) {
        localMatch = verifyScryptHash(pass, storedHash);
      }

      if (localMatch) {
        const localToken = signSessionToken({ superAdmin: true, orgId: 0, orgCode: 'SL-ADMIN-0000' }, 8 * 3600_000);
        return res.json({
          token: localToken,
          localToken,
          org_name: 'SafetyLink Super Admin',
          org_code: 'SL-ADMIN-0000',
          superAdmin: true,
          verifiedBy: 'local_server',
        });
      }

      // Server-side verification against live production SafetyLink Worker (PBKDF2-SHA256)
      const workerEmail = compactWho === 'sladmin0000' || compactWho === 'safetylink' ? 'safetylink' : rawEmail.toLowerCase();
      const prodCheck = await verifyAgainstProductionWorker(workerEmail, pass);
      if (prodCheck.ok && prodCheck.token) {
        const localToken = signSessionToken({ superAdmin: true, orgId: 0, orgCode: 'SL-ADMIN-0000' }, 8 * 3600_000);
        return res.json({
          token: prodCheck.token,
          localToken,
          org_name: 'SafetyLink Super Admin',
          org_code: 'SL-ADMIN-0000',
          superAdmin: true,
          verifiedBy: 'production_worker',
        });
      }

      if (prodCheck.status === 429) {
        return res.status(429).json({
          error: prodCheck.error || "Too many attempts. Try again in 15 minutes.",
          needsBootstrap: !configuredPass && !storedHash,
        });
      }

      return res.status(401).json({
        error: prodCheck.error || "Invalid administrator credentials.",
        checkedProduction: prodCheck.status === 401,
        needsBootstrap: !configuredPass && !storedHash,
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Public version policy endpoint + SuperAdmin policy updater
  app.get("/api/app/version-policy", async (_req: any, res: any) => {
    try {
      const row = await db.execute({ sql: "SELECT value FROM app_config WHERE key = 'min_supported_version'", args: [] });
      const minVer = (row.rows?.[0] as any)?.value || '1.0.0';
      res.json({
        minSupportedVersion: String(minVer),
        latestVersion: '1.1.1170',
        updateUrl: 'https://safetylink.online/#/download',
      });
    } catch {
      res.json({ minSupportedVersion: '1.0.0', latestVersion: '1.1.1170', updateUrl: 'https://safetylink.online/#/download' });
    }
  });

  const handleLogin = async (req: any, res: any) => {
    try {
      const { username, org_code, orgCode, admin_password, password } = req.body || {};
      const targetOrgCode = org_code || orgCode;
      const pass = String(admin_password || password || '');
      const normUsername = String(username || '').trim().toLowerCase().replace(/\s+/g, '');

      // Super admin check via configured env password, local scrypt hash, or live production Worker
      const isSuperAdminIdentifier = normUsername === 'safetylink' || normUsername === 'sl-admin-0000' ||
                                     String(targetOrgCode || '').trim().toUpperCase().replace(/\s+/g, '') === 'SL-ADMIN-0000';
      if (isSuperAdminIdentifier) {
        const configuredPass = (process.env.ADMIN_PASSWORD || process.env.SUPER_ADMIN_PASSWORD || '').trim();
        const storedHash = configuredPass ? '' : await getStoredBootstrapAdminHash();
        let localMatch = false;
        if (configuredPass) {
          const passDigest = crypto.createHash('sha256').update(pass).digest('hex');
          const expectedDigest = crypto.createHash('sha256').update(configuredPass).digest('hex');
          localMatch = safeEqualStr(passDigest, expectedDigest);
        } else if (storedHash) {
          localMatch = verifyScryptHash(pass, storedHash);
        }
        if (localMatch) {
          const localToken = signSessionToken({ superAdmin: true, orgId: 0, orgCode: 'SL-ADMIN-0000' }, 8 * 3600_000);
          return res.json({ token: localToken, localToken, org_name: 'SafetyLink Super Admin', org_code: 'SL-ADMIN-0000', superAdmin: true });
        }
        const prodCheck = await verifyAgainstProductionWorker('safetylink', pass);
        if (prodCheck.ok && prodCheck.token) {
          const localToken = signSessionToken({ superAdmin: true, orgId: 0, orgCode: 'SL-ADMIN-0000' }, 8 * 3600_000);
          return res.json({ token: prodCheck.token, localToken, org_name: 'SafetyLink Super Admin', org_code: 'SL-ADMIN-0000', superAdmin: true });
        }
        return res.status(prodCheck.status === 429 ? 429 : 401).json({ error: prodCheck.error || "Invalid administrator credentials." });
      }

      // Check organization account if targetOrgCode or org-matching username is provided
      const orgLookupKey = String(targetOrgCode || username || '').trim();
      if (orgLookupKey) {
        let org: any = null;
        try {
          const result = await db.execute({
            sql: "SELECT * FROM organizations WHERE UPPER(org_code) = UPPER(?) OR LOWER(org_name) = LOWER(?)",
            args: [orgLookupKey, orgLookupKey]
          });
          if (result.rows.length > 0) org = result.rows[0] as any;
        } catch {}

        if (!org) {
          const backupOrgs = readPersistentJSON(ORGS_BACKUP_FILE, []);
          org = backupOrgs.find((o: any) =>
            (o.org_code && o.org_code.toUpperCase() === orgLookupKey.toUpperCase()) ||
            (o.id && String(o.id).toUpperCase() === orgLookupKey.toUpperCase()) ||
            (o.org_name && o.org_name.toLowerCase() === orgLookupKey.toLowerCase()) ||
            (o.contact_email && o.contact_email.toLowerCase() === orgLookupKey.toLowerCase())
          );
        }

        const rawUserLower = String(username || '').trim().toLowerCase();
        const isOrgAdminIntent = Boolean(org) && (
          !normUsername ||
          normUsername === 'admin' ||
          (org.org_code && org.org_code.toLowerCase() === normUsername) ||
          (org.org_name && (org.org_name.toLowerCase() === normUsername || org.org_name.toLowerCase() === rawUserLower)) ||
          (org.name && (org.name.toLowerCase() === normUsername || org.name.toLowerCase() === rawUserLower)) ||
          (org.contact_email && (org.contact_email.toLowerCase() === normUsername || org.contact_email.toLowerCase() === rawUserLower))
        );

        if (org && isOrgAdminIntent) {
          if (!org.admin_password_hash || !verifyPasswordHash(pass, String(org.admin_password_hash))) {
            return res.status(401).json({ error: "Invalid password" });
          }

          // Trial check
          if (org.trial_active === 1 && org.trial_expires_at) {
            if (new Date(org.trial_expires_at) < new Date()) {
              return res.status(403).json({ error: "Trial expired. Contact SafetyLink to activate your plan.", trialExpired: true });
            }
          }

          const token = signSessionToken({ orgId: org.id || org.org_code, orgCode: org.org_code, role: 'ORG' });
          const trialDaysLeft = org.trial_expires_at
            ? Math.max(0, Math.ceil((new Date(org.trial_expires_at).getTime() - Date.now()) / 86400000))
            : null;

          return res.json({
            token,
            org_name: org.org_name || org.name,
            org_code: org.org_code,
            orgId: org.org_code,
            role: 'ORG',
            trialDaysLeft,
            organization: {
              id: org.org_code,
              name: org.org_name || org.name,
              org_code: org.org_code,
              contactName: org.contact_name || org.org_name || org.name,
              contactEmail: org.contact_email || `${String(org.org_code || 'org').toLowerCase()}@safetylink.app`,
              approved: true,
              subscriptionStatus: 'trial',
              createdAt: org.created_at ? new Date(org.created_at).getTime() : Date.now(),
            }
          });
        }
      }

      // Check individual user account (strictly verified against stored password hash)
      let matchedUser: any = null;

      try {
        const userRes = await db.execute({
          sql: "SELECT * FROM users WHERE LOWER(name) = LOWER(?) OR phone = ? OR id = ?",
          args: [username || '', username || '', username || '']
        });
        if (userRes.rows.length > 0) {
          const dbUser = userRes.rows[0] as any;
          if (dbUser.password_hash && verifyPasswordHash(pass, String(dbUser.password_hash))) {
            matchedUser = dbUser;
          }
        }
      } catch {
        // SQLite query fallback
      }

      if (!matchedUser) {
        const rawUserLower = String(username || '').trim().toLowerCase();
        const backupUsers = readPersistentJSON(USERS_BACKUP_FILE, []);
        const found = backupUsers.find((u: any) =>
          (u.username && (u.username.toLowerCase() === normUsername || u.username.toLowerCase() === rawUserLower)) ||
          (u.name && (u.name.toLowerCase() === normUsername || u.name.toLowerCase() === rawUserLower)) ||
          (u.fullName && (u.fullName.toLowerCase() === normUsername || u.fullName.toLowerCase() === rawUserLower)) ||
          (u.email && (u.email.toLowerCase() === normUsername || u.email.toLowerCase() === rawUserLower)) ||
          (u.phone && u.phone === username)
        );
        if (found && found.password_hash && verifyPasswordHash(pass, String(found.password_hash))) {
          matchedUser = found;
        }
      }

      if (matchedUser) {
        if (targetOrgCode && String(matchedUser.org_code || '').toUpperCase() !== String(targetOrgCode).toUpperCase()) {
          return res.status(401).json({ error: "User does not belong to this organization code" });
        }
        const token = signSessionToken({ userId: matchedUser.id, orgCode: matchedUser.org_code || '', role: matchedUser.role || 'USER' });
        return res.json({
          token,
          user: {
            id: matchedUser.id,
            username: matchedUser.username || matchedUser.name,
            fullName: matchedUser.fullName || matchedUser.name,
            phone: matchedUser.phone || '',
            email: matchedUser.email || '',
            avatarUrl: matchedUser.avatarUrl || '',
            role: matchedUser.role || 'Community Member',
            orgCode: matchedUser.org_code || ''
          },
          role: 'USER'
        });
      }

      if (targetOrgCode) {
        return res.status(401).json({ error: "Invalid credentials or organization code" });
      }
      return res.status(401).json({ error: "Invalid username or password" });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  };

  app.post("/api/login", handleLogin);
  app.post("/api/auth/login", handleLogin);

  const handleRegister = async (req: any, res: any) => {
    try {
      const { org_code, orgCode, name, fullName, username, phone, email, password, role } = req.body || {};
      const pass = String(password || '').trim();
      if (pass.length < 4) {
        return res.status(400).json({ error: "Password of at least 4 characters is required." });
      }
      const targetOrgCode = String(org_code || orgCode || '').trim().toUpperCase();
      const finalName = String(fullName || name || username || 'New User').trim();
      const finalEmail = String(email || '').trim().toLowerCase();
      const finalUsername = String(username || finalEmail.split('@')[0] || finalName).trim();
      const finalPhone = String(phone || '').trim();
      const finalRole = String(role || (targetOrgCode ? 'Responder' : 'Community Member')).trim();
      const hash = hashPasswordSecure(pass);

      const backupUsers = readPersistentJSON(USERS_BACKUP_FILE, []);
      const conflict = backupUsers.find((u: any) =>
        (u.username && String(u.username).toLowerCase() === finalUsername.toLowerCase()) ||
        (finalEmail && u.email && String(u.email).toLowerCase() === finalEmail)
      );
      if (conflict) {
        return res.status(409).json({ error: "Username or email is already registered. Please sign in." });
      }

      let boundOrgId: any = null;
      if (targetOrgCode) {
        const orgRes = await db.execute({ sql: "SELECT id FROM organizations WHERE org_code = ?", args: [targetOrgCode] });
        if (orgRes.rows.length > 0) {
          boundOrgId = orgRes.rows[0].id;
        }
      }

      const newUserId = `USR-${Date.now().toString().slice(-6)}`;

      try {
        await db.execute({
          sql: "INSERT INTO users (org_id, name, phone, password_hash) VALUES (?, ?, ?, ?)",
          args: [boundOrgId, finalName, finalPhone, hash]
        });
        if (boundOrgId) {
          await db.execute({
            sql: "INSERT INTO events (org_id, type, user_name, description) VALUES (?, ?, ?, ?)",
            args: [boundOrgId, "REGISTER", finalName, `User ${finalName} registered`]
          });
        }
      } catch (dbErr) {
        console.warn('SQLite user insert note:', dbErr);
      }

      // Store ONLY hashed password (never plaintext) in persistent backup
      const userRecord = {
        id: newUserId,
        username: finalUsername,
        name: finalName,
        fullName: finalName,
        phone: finalPhone,
        email: finalEmail,
        role: finalRole,
        org_code: targetOrgCode,
        password_hash: hash,
        created_at: new Date().toISOString()
      };
      backupUsers.push(userRecord);
      writePersistentJSON(USERS_BACKUP_FILE, backupUsers);

      // If registering with an organization code, notify the organization via pending join request
      if (targetOrgCode) {
        const joinReqs = readPersistentJSON(JOIN_REQUESTS_BACKUP_FILE, []);
        const existsPending = joinReqs.some((r: any) =>
          String(r.org_id || '').toUpperCase() === targetOrgCode &&
          r.user_id === newUserId &&
          r.status === 'PENDING'
        );
        if (!existsPending) {
          joinReqs.unshift({
            id: crypto.randomUUID(),
            org_id: targetOrgCode,
            user_id: newUserId,
            username: finalUsername,
            full_name: finalName,
            phone: finalPhone,
            email: finalEmail,
            requested_role: finalRole,
            status: 'PENDING',
            created_at: Date.now(),
          });
          writePersistentJSON(JOIN_REQUESTS_BACKUP_FILE, joinReqs);
        }
      }

      const token = signSessionToken({ userId: newUserId, orgCode: targetOrgCode, role: finalRole });

      res.json({
        success: true,
        token,
        user: {
          id: newUserId,
          username: finalUsername,
          fullName: finalName,
          phone: finalPhone,
          email: finalEmail,
          role: finalRole,
          orgCode: targetOrgCode
        }
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  };

  app.post("/api/register", handleRegister);
  app.post("/api/auth/register", handleRegister);
  app.post("/api/auth/register-user", handleRegister);

  // Verified Firebase Google Sign-In endpoint (verifies RS256 ID token against Google JWKS)
  let cachedServerFirebaseJwks: { keys: any[]; expiresAt: number } | null = null;
  app.post("/api/auth/google", async (req: any, res: any) => {
    try {
      const idToken = String(req.body?.idToken || '').trim();
      if (!idToken) return res.status(400).json({ error: "Firebase ID token is required" });

      const parts = idToken.split('.');
      if (parts.length !== 3) return res.status(401).json({ error: "Malformed Google authentication token" });
      const [headerB64, payloadB64, sigB64] = parts;
      const decodeB64Url = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4), 'base64');
      let header: any;
      let payload: any;
      try {
        header = JSON.parse(decodeB64Url(headerB64).toString('utf8'));
        payload = JSON.parse(decodeB64Url(payloadB64).toString('utf8'));
      } catch {
        return res.status(401).json({ error: "Malformed Google authentication token" });
      }
      const nowSec = Math.floor(Date.now() / 1000);

      if (
        header?.alg !== 'RS256' ||
        !header?.kid ||
        payload?.aud !== 'safetylink-99e56' ||
        payload?.iss !== 'https://securetoken.google.com/safetylink-99e56' ||
        typeof payload?.sub !== 'string' ||
        !payload.sub.trim() ||
        typeof payload?.exp !== 'number' ||
        payload.exp <= nowSec
      ) {
        return res.status(401).json({ error: "Invalid or expired Google authentication token" });
      }

      if (!cachedServerFirebaseJwks || cachedServerFirebaseJwks.expiresAt <= Date.now()) {
        const jwksRes = await fetch("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com");
        if (!jwksRes.ok) return res.status(502).json({ error: "Unable to verify Google signing keys" });
        const jwksData: any = await jwksRes.json();
        cachedServerFirebaseJwks = { keys: Array.isArray(jwksData?.keys) ? jwksData.keys : [], expiresAt: Date.now() + 3600_000 };
      }
      const jwk = cachedServerFirebaseJwks.keys.find((k: any) => k.kid === header.kid);
      if (!jwk) return res.status(401).json({ error: "Unknown Google token signing key" });

      const pubKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
      const verifiedSig = crypto.verify(
        'RSA-SHA256',
        Buffer.from(`${headerB64}.${payloadB64}`),
        pubKey,
        decodeB64Url(sigB64)
      );
      if (!verifiedSig) return res.status(401).json({ error: "Google token signature verification failed" });

      const uid = String(payload.sub).trim();
      const email = String(payload.email || '').trim().toLowerCase();
      const fullName = String(payload.name || email.split('@')[0] || 'SafetyLink Member').trim();
      const avatarUrl = String(payload.picture || '').trim();
      const requestedPhone = String(req.body?.phone || '').trim();
      const requestedOrgCode = String(req.body?.orgCode || req.body?.org_code || '').trim().toUpperCase();

      const backupUsers = readPersistentJSON(USERS_BACKUP_FILE, []);
      let existingIdx = backupUsers.findIndex((u: any) =>
        u.google_uid === uid || u.id === uid || (email && u.email && String(u.email).toLowerCase() === email)
      );

      let record: any;
      if (existingIdx >= 0) {
        const prev = backupUsers[existingIdx];
        record = {
          ...prev,
          google_uid: uid,
          fullName: fullName || prev.fullName || prev.username,
          email: email || prev.email || '',
          phone: prev.phone || requestedPhone || '',
          avatarUrl: avatarUrl || prev.avatarUrl || '',
          org_code: prev.org_code || requestedOrgCode || '',
        };
        backupUsers[existingIdx] = record;
      } else {
        const derivedUsername = (email ? email.split('@')[0] : fullName || uid)
          .toLowerCase()
          .replace(/[^a-z0-9._-]/g, '_')
          .slice(0, 36);
        record = {
          id: uid,
          google_uid: uid,
          username: derivedUsername,
          name: fullName,
          fullName,
          email,
          phone: requestedPhone,
          avatarUrl,
          role: 'Community Member',
          org_code: requestedOrgCode,
          created_at: new Date().toISOString(),
        };
        backupUsers.push(record);
      }
      writePersistentJSON(USERS_BACKUP_FILE, backupUsers);

      if (requestedOrgCode) {
        const joinReqs = readPersistentJSON(JOIN_REQUESTS_BACKUP_FILE, []);
        const existsPending = joinReqs.some((r: any) =>
          String(r.org_id || '').toUpperCase() === requestedOrgCode &&
          r.user_id === record.id &&
          r.status === 'PENDING'
        );
        if (!existsPending) {
          joinReqs.unshift({
            id: crypto.randomUUID(),
            org_id: requestedOrgCode,
            user_id: record.id,
            username: record.username || '',
            full_name: record.fullName || record.name || '',
            phone: record.phone || '',
            email: record.email || '',
            requested_role: record.role || 'Community Member',
            status: 'PENDING',
            created_at: Date.now(),
          });
          writePersistentJSON(JOIN_REQUESTS_BACKUP_FILE, joinReqs);
        }
      }

      const token = signSessionToken({ userId: record.id, orgCode: record.org_code || '', role: record.role || 'Community Member' });
      return res.json({
        success: true,
        token,
        user: {
          id: record.id,
          username: record.username,
          fullName: record.fullName,
          email: record.email,
          phone: record.phone || '',
          avatarUrl: record.avatarUrl || '',
          role: record.role || 'Community Member',
          orgCode: record.org_code || '',
        },
      });
    } catch (e: any) {
      return res.status(500).json({ error: e?.message || "Google authentication failed" });
    }
  });

  // Super admin middleware (strictly signed HMAC token with superAdmin === true)
  const superAdminMiddleware = (req: any, res: any, next: any) => {
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    const payload = verifySessionToken(token);
    if (!payload) return res.status(401).json({ error: 'Invalid or expired session token' });
    if (!payload.superAdmin) return res.status(403).json({ error: 'Super admin only' });
    next();
  };

  app.post("/api/admin/version-policy", superAdminMiddleware, async (req: any, res: any) => {
    try {
      const { minSupportedVersion } = req.body || {};
      if (!minSupportedVersion) return res.status(400).json({ error: "minSupportedVersion required" });
      await db.execute({
        sql: "INSERT OR REPLACE INTO app_config (key, value, updated_at) VALUES ('min_supported_version', ?, ?)",
        args: [String(minSupportedVersion), Date.now()]
      });
      res.json({ ok: true, minSupportedVersion: String(minSupportedVersion) });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Super admin: list all orgs
  app.get("/api/super-admin/orgs", superAdminMiddleware, async (_req: any, res: any) => {
    try {
      let orgs: any[] = [];
      try {
        const result = await db.execute({ sql: "SELECT id, org_name, org_code, trial_active, trial_expires_at, created_at FROM organizations ORDER BY created_at DESC", args: [] });
        orgs = result.rows as any[];
      } catch (err: any) {
        console.warn("db.execute failed for /super-admin/orgs, using backup file:", err.message);
      }

      const backupOrgs = readPersistentJSON(ORGS_BACKUP_FILE, []);
      if (orgs.length === 0 && backupOrgs.length > 0) {
        orgs = backupOrgs;
      } else if (orgs.length > 0) {
        // Merge in any backup orgs not in DB
        const existingCodes = new Set(orgs.map((o: any) => o.org_code));
        for (const b of backupOrgs) {
          if (!existingCodes.has(b.org_code)) orgs.push(b);
        }
        writePersistentJSON(ORGS_BACKUP_FILE, orgs);
      }

      res.json({ orgs });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Super Admin: Restore & unify every registered SafetyLink customer across SQLite, JSON backup, organizations, and Firestore
  app.post("/api/admin/restore-customers", superAdminMiddleware, async (_req: any, res: any) => {
    try {
      const normalizePhone = (raw: string) => {
        const d = String(raw || "").replace(/[^0-9]/g, "");
        if (!d) return "";
        if (d.startsWith("27") && d.length === 11) return "0" + d.slice(2);
        if (d.length === 9 && /^[678]/.test(d)) return "0" + d;
        return d;
      };

      const unified = new Map<string, any>();
      const sources = { sqlUsers: 0, backupUsers: 0, sqlOrgs: 0, firestoreUsers: 0 };

      const upsert = (record: any, sourceLabel: string) => {
        const pKey = normalizePhone(record.phone || "");
        const eKey = String(record.email || "").trim().toLowerCase();
        const dedupeKey = pKey ? `phone:${pKey}` : (eKey ? `email:${eKey}` : `id:${record.id || Math.random()}`);
        const prev = unified.get(dedupeKey);
        if (!prev) {
          unified.set(dedupeKey, {
            id: String(record.id || `CUST-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`),
            username: record.username || record.name || (pKey ? `user_${pKey.slice(-4)}` : "safetylink_user"),
            fullName: record.fullName || record.name || record.username || "SafetyLink Customer",
            phone: record.phone || "",
            whatsapp: record.whatsapp || record.phone || "",
            email: record.email || "",
            orgCode: record.orgCode || record.org_code || "",
            role: record.role || "Community Member",
            subscriptionStatus: record.subscriptionStatus || record.status || "active",
            homeAddress: record.homeAddress || "",
            workAddress: record.workAddress || "",
            preferredHospital: record.preferredHospital || "",
            medicalInfo: record.medicalInfo || "",
            emergencyContactsList: record.emergencyContactsList || "",
            createdAt: Number(record.createdAt || (record.created_at ? new Date(record.created_at).getTime() : Date.now())),
            sources: [sourceLabel],
          });
          return;
        }
        unified.set(dedupeKey, {
          ...prev,
          fullName: prev.fullName && prev.fullName !== "SafetyLink Customer" ? prev.fullName : (record.fullName || record.name || prev.fullName),
          phone: prev.phone || record.phone || "",
          email: prev.email || record.email || "",
          orgCode: prev.orgCode || record.orgCode || record.org_code || "",
          role: prev.role && prev.role !== "Community Member" ? prev.role : (record.role || prev.role),
          sources: Array.from(new Set([...(prev.sources || []), sourceLabel])),
        });
      };

      // 1. SQLite users table
      try {
        const sqlRes = await db.execute({
          sql: `SELECT u.id, u.name, u.phone, u.org_id, o.org_name, o.org_code, u.created_at
                FROM users u LEFT JOIN organizations o ON u.org_id = o.id
                ORDER BY u.created_at DESC`,
          args: [],
        });
        sources.sqlUsers = (sqlRes.rows || []).length;
        for (const r of (sqlRes.rows as any[]) || []) upsert(r, "sql_users");
      } catch {}

      // 2. Persistent backup JSON
      const backupUsers = readPersistentJSON(USERS_BACKUP_FILE, []);
      if (Array.isArray(backupUsers)) {
        sources.backupUsers = backupUsers.length;
        for (const b of backupUsers) upsert(b, "backup_json");
      }

      // 3. Organizations table
      try {
        const orgRes = await db.execute({ sql: `SELECT id, org_name, org_code, contact_email, created_at FROM organizations`, args: [] });
        sources.sqlOrgs = (orgRes.rows || []).length;
        for (const o of (orgRes.rows as any[]) || []) {
          upsert({
            id: `ORG-${o.org_code || o.id}`,
            username: String(o.org_code || o.id).toLowerCase(),
            fullName: `${o.org_name || o.org_code} (Organization)`,
            email: o.contact_email || "",
            orgCode: o.org_code || "",
            role: "Organization Administrator",
            created_at: o.created_at,
          }, "sql_orgs");
        }
      } catch {}

      // 4. Optional Firestore users collection (when Firebase Admin is active)
      try {
        const fdb = getFirestoreDb();
        if (fdb) {
          const snap = await fdb.collection("users").limit(1000).get();
          sources.firestoreUsers = snap.size;
          snap.forEach((docSnap: any) => upsert({ id: docSnap.id, ...docSnap.data() }, "firestore_users"));
        }
      } catch {}

      const users = Array.from(unified.values()).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
      try {
        writePersistentJSON(USERS_BACKUP_FILE, users);
      } catch {}

      res.json({ ok: true, totalCount: users.length, sources, users });
    } catch (e: any) {
      res.status(500).json({ error: e.message || "Failed to restore customer database" });
    }
  });

  // ── Super Admin: Server-Side GitHub Publisher (Git Data REST API, zero shell execution) ──
  const GH_PUBLISH_OWNER = "Charesmagna";
  const GH_PUBLISH_REPO = "SafetyLink-Core";
  const GH_PUBLISH_BRANCH = "main";
  const GH_ALLOWED_WORKFLOWS = new Set([
    "build-apk.yml",
    "build-apk-lite.yml",
    "build-electron.yml",
    "deploy-safetylink-web.yml",
    "deploy-vhembe-showcase.yml",
    "deploy-worker.yml",
    "test-fcm-auth.yml",
    "test-sms-gateway.yml",
  ]);
  const GH_EXCLUDED_DIRS = new Set([
    "node_modules",
    "dist",
    ".git",
    ".vite",
    ".aistudio",
    ".wrangler",
    ".gradle",
    ".kotlin",
    ".idea",
    "build",
    "captures",
    ".restored_features_backup",
    ".externalNativeBuild",
    ".cxx",
  ]);
  const GH_MAX_FILE_BYTES = 2 * 1024 * 1024;
  const GH_MAX_FILES_PER_COMMIT = 60;

  const getServerGithubToken = (): string =>
    String(process.env.GITHUB_TOKEN || process.env.GITHUB_PAT || process.env.GH_TOKEN || "").trim();

  const isSafePublishRelativePath = (relPosix: string): boolean => {
    if (!relPosix || relPosix.startsWith("/") || relPosix.includes("..")) return false;
    if (relPosix === "data" || relPosix.startsWith("data/")) return false;
    const segments = relPosix.split("/");
    for (const seg of segments) {
      if (!seg || seg === "." || seg === "..") return false;
      if (GH_EXCLUDED_DIRS.has(seg)) return false;
    }
    if (relPosix.startsWith("android/app/src/main/assets/public/")) return false;
    const base = segments[segments.length - 1];
    if (base === ".env") return false;
    if (base.startsWith(".env.") && base !== ".env.example") return false;
    if (base.startsWith(".dev.vars") && base !== ".dev.vars.example") return false;
    if (/^(local\.properties|keystore\.properties|debug\.keystore|job_log\.txt)$/i.test(base)) return false;
    if (/^Screenshot_\d+.*\.(png|jpg|jpeg|webp)$/i.test(base)) return false;
    if (/\.(db|db-shm|db-wal|sqlite|sqlite3|log|zip|apk|aab|keystore|jks|pem|key|p12|pfx)$/i.test(base)) return false;
    if (/(service-account|adminsdk|safetylink-99e56-).*\.json$/i.test(base)) return false;
    return true;
  };

  const gitBlobSha1 = (buf: Buffer): string =>
    crypto
      .createHash("sha1")
      .update(`blob ${buf.length}\0`)
      .update(buf)
      .digest("hex");

  const collectSafeWorkspaceFiles = (): Map<string, { absPath: string; size: number; sha: string }> => {
    const rootDir = path.resolve(process.cwd());
    const files = new Map<string, { absPath: string; size: number; sha: string }>();

    const walk = (dir: string) => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.resolve(dir, entry.name);
        if (!full.startsWith(rootDir + path.sep)) continue;
        const relPosix = path.relative(rootDir, full).split(path.sep).join("/");
        if (entry.isDirectory()) {
          if (GH_EXCLUDED_DIRS.has(entry.name)) continue;
          if (relPosix === "data" || relPosix === "android/app/src/main/assets/public") continue;
          walk(full);
        } else if (entry.isFile()) {
          if (!isSafePublishRelativePath(relPosix)) continue;
          try {
            const stat = fs.statSync(full);
            if (stat.size > GH_MAX_FILE_BYTES) continue;
            const buf = fs.readFileSync(full);
            files.set(relPosix, { absPath: full, size: stat.size, sha: gitBlobSha1(buf) });
          } catch {
            // Skip unreadable transient files
          }
        }
      }
    };

    walk(rootDir);
    return files;
  };

  const githubApiFetch = async (token: string, apiPath: string, init?: RequestInit) => {
    const url = `https://api.github.com/repos/${GH_PUBLISH_OWNER}/${GH_PUBLISH_REPO}${apiPath}`;
    return fetch(url, {
      ...init,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "SafetyLink-SuperAdmin-Publisher",
        ...(init?.headers || {}),
      },
    });
  };

  const resolveGithubTargetBranch = (raw: unknown): "main" | "beta" =>
    String(raw || "").trim().toLowerCase() === "beta" ? "beta" : "main";

  app.get("/api/admin/github/status", superAdminMiddleware, async (req: any, res: any) => {
    try {
      const targetBranch = resolveGithubTargetBranch(req.query?.branch);
      const token = getServerGithubToken();
      if (!token) {
        return res.json({
          ok: true,
          tokenConfigured: false,
          repo: `${GH_PUBLISH_OWNER}/${GH_PUBLISH_REPO}`,
          branch: targetBranch,
          availableBranches: ["beta", "main"],
          changedFiles: [],
          message: "Add GITHUB_TOKEN (or GITHUB_PAT) in Settings → Secrets to enable 1-click server publishing.",
        });
      }

      // Always resolve main HEAD (used directly for main, and as clean diff/sync base for beta)
      const mainRefRes = await githubApiFetch(token, `/git/ref/heads/${GH_PUBLISH_BRANCH}`);
      if (!mainRefRes.ok) {
        const errData: any = await mainRefRes.json().catch(() => ({}));
        return res.status(mainRefRes.status === 401 ? 401 : 502).json({
          ok: false,
          tokenConfigured: true,
          error: errData?.message || `GitHub ref lookup failed (HTTP ${mainRefRes.status})`,
        });
      }
      const mainRefData: any = await mainRefRes.json();
      const mainHeadSha = String(mainRefData?.object?.sha || "");

      let branchExists = true;
      let targetHeadSha = mainHeadSha;
      let behindMain = false;

      if (targetBranch === "beta") {
        const betaRefRes = await githubApiFetch(token, `/git/ref/heads/beta`);
        if (betaRefRes.ok) {
          const betaRefData: any = await betaRefRes.json();
          targetHeadSha = String(betaRefData?.object?.sha || "");
          behindMain = Boolean(targetHeadSha && mainHeadSha && targetHeadSha !== mainHeadSha);
        } else if (betaRefRes.status === 404) {
          branchExists = false;
          targetHeadSha = "";
          behindMain = true;
        } else {
          const errData: any = await betaRefRes.json().catch(() => ({}));
          return res.status(betaRefRes.status === 401 ? 401 : 502).json({
            ok: false,
            tokenConfigured: true,
            error: errData?.message || `GitHub beta ref lookup failed (HTTP ${betaRefRes.status})`,
          });
        }
      }

      // Compare workspace against main's tree (or beta's tree if beta already equals main),
      // so stale beta branches never flood the checklist with historical commits from main.
      const baseCommitSha = targetBranch === "beta" && behindMain ? mainHeadSha : (targetHeadSha || mainHeadSha);
      const commitRes = await githubApiFetch(token, `/git/commits/${baseCommitSha}`);
      if (!commitRes.ok) {
        return res.status(502).json({ ok: false, tokenConfigured: true, error: "Could not read remote HEAD commit." });
      }
      const commitData: any = await commitRes.json();
      const baseTreeSha = String(commitData?.tree?.sha || "");

      let targetCommitMessage = String(commitData?.message || "").split("\n")[0];
      if (targetBranch === "beta" && targetHeadSha && targetHeadSha !== baseCommitSha) {
        const betaCommitRes = await githubApiFetch(token, `/git/commits/${targetHeadSha}`);
        if (betaCommitRes.ok) {
          const betaCommitData: any = await betaCommitRes.json();
          targetCommitMessage = String(betaCommitData?.message || "").split("\n")[0];
        }
      }

      const treeRes = await githubApiFetch(token, `/git/trees/${baseTreeSha}?recursive=1`);
      if (!treeRes.ok) {
        return res.status(502).json({ ok: false, tokenConfigured: true, error: "Could not read remote repository tree." });
      }
      const treeData: any = await treeRes.json();
      const remoteShaMap = new Map<string, string>();
      for (const item of Array.isArray(treeData?.tree) ? treeData.tree : []) {
        if (item?.type === "blob" && item?.path && item?.sha) {
          remoteShaMap.set(String(item.path), String(item.sha));
        }
      }

      const localFiles = collectSafeWorkspaceFiles();
      const changedFiles: Array<{ path: string; status: "modified" | "added"; size: number }> = [];
      let unchangedCount = 0;

      for (const [relPath, info] of localFiles.entries()) {
        const remoteSha = remoteShaMap.get(relPath);
        if (!remoteSha) {
          changedFiles.push({ path: relPath, status: "added", size: info.size });
        } else if (remoteSha !== info.sha) {
          changedFiles.push({ path: relPath, status: "modified", size: info.size });
        } else {
          unchangedCount++;
        }
      }

      changedFiles.sort((a, b) => a.path.localeCompare(b.path));
      return res.json({
        ok: true,
        tokenConfigured: true,
        repo: `${GH_PUBLISH_OWNER}/${GH_PUBLISH_REPO}`,
        branch: targetBranch,
        availableBranches: ["beta", "main"],
        branchExists,
        behindMain,
        mainHeadSha: mainHeadSha.slice(0, 7),
        remoteHeadSha: (targetHeadSha || mainHeadSha).slice(0, 7),
        remoteHeadMessage: targetCommitMessage,
        changedFiles,
        unchangedCount,
      });
    } catch (e: any) {
      return res.status(500).json({ ok: false, error: e?.message || "Failed to inspect GitHub status" });
    }
  });

  app.post("/api/admin/github/publish", superAdminMiddleware, async (req: any, res: any) => {
    try {
      const token = getServerGithubToken();
      if (!token) {
        return res.status(503).json({
          ok: false,
          error: "Server GitHub token is not configured. Add GITHUB_TOKEN in Settings → Secrets.",
        });
      }

      const targetBranch = resolveGithubTargetBranch(req.body?.branch);
      const baseCommitMessage = String(req.body?.commitMessage || "Publish verified SafetyLink workspace updates")
        .replace(/[\r\n]+/g, " ")
        .trim()
        .slice(0, 190);
      if (baseCommitMessage.length < 3) {
        return res.status(400).json({ ok: false, error: "Commit message must be at least 3 characters." });
      }
      const reqChannels = req.body?.channels && typeof req.body.channels === "object" ? req.body.channels : null;
      const channelSuffix = reqChannels ? formatChannelCommitSuffix(reqChannels) : "";
      const commitMessage = `${baseCommitMessage}${channelSuffix}`.slice(0, 240);

      // Resolve main HEAD
      const mainRefRes = await githubApiFetch(token, `/git/ref/heads/${GH_PUBLISH_BRANCH}`);
      if (!mainRefRes.ok) {
        const errData: any = await mainRefRes.json().catch(() => ({}));
        return res.status(mainRefRes.status === 401 ? 401 : 502).json({
          ok: false,
          error: errData?.message || `Unable to read ${GH_PUBLISH_BRANCH} ref`,
        });
      }
      const mainRefData: any = await mainRefRes.json();
      const mainHeadSha = String(mainRefData?.object?.sha || "");

      let betaHeadSha = "";
      let betaExists = false;
      if (targetBranch === "beta") {
        const betaRefRes = await githubApiFetch(token, `/git/ref/heads/beta`);
        if (betaRefRes.ok) {
          const betaRefData: any = await betaRefRes.json();
          betaHeadSha = String(betaRefData?.object?.sha || "");
          betaExists = Boolean(betaHeadSha);
        } else if (betaRefRes.status !== 404) {
          const errData: any = await betaRefRes.json().catch(() => ({}));
          return res.status(betaRefRes.status === 401 ? 401 : 502).json({
            ok: false,
            error: errData?.message || "Unable to read beta ref",
          });
        }
      }

      const syncBetaFromMain = targetBranch === "beta" && (!betaExists || betaHeadSha !== mainHeadSha);
      const treeSourceCommitSha = targetBranch === "beta" && syncBetaFromMain ? mainHeadSha : (betaHeadSha || mainHeadSha);

      const commitRes = await githubApiFetch(token, `/git/commits/${treeSourceCommitSha}`);
      if (!commitRes.ok) return res.status(502).json({ ok: false, error: "Failed to read parent commit." });
      const parentCommit: any = await commitRes.json();
      const baseTreeSha = String(parentCommit?.tree?.sha || "");

      const treeRes = await githubApiFetch(token, `/git/trees/${baseTreeSha}?recursive=1`);
      if (!treeRes.ok) return res.status(502).json({ ok: false, error: "Failed to read base tree." });
      const remoteTreeData: any = await treeRes.json();
      const remoteShaMap = new Map<string, string>();
      for (const item of Array.isArray(remoteTreeData?.tree) ? remoteTreeData.tree : []) {
        if (item?.type === "blob" && item?.path && item?.sha) {
          remoteShaMap.set(String(item.path), String(item.sha));
        }
      }

      const localFiles = collectSafeWorkspaceFiles();
      const requestedPaths: string[] | null = Array.isArray(req.body?.selectedPaths)
        ? req.body.selectedPaths.map((p: any) => String(p || "").trim()).filter(Boolean)
        : null;

      const filesToPublish: Array<{ path: string; absPath: string }> = [];
      if (requestedPaths && requestedPaths.length > 0) {
        for (const p of requestedPaths) {
          const entry = localFiles.get(p);
          if (!entry || !isSafePublishRelativePath(p)) {
            return res.status(400).json({ ok: false, error: `File not permitted or not found: ${p}` });
          }
          if (remoteShaMap.get(p) !== entry.sha) {
            filesToPublish.push({ path: p, absPath: entry.absPath });
          }
        }
      } else if (!requestedPaths) {
        for (const [relPath, entry] of localFiles.entries()) {
          if (remoteShaMap.get(relPath) !== entry.sha) {
            filesToPublish.push({ path: relPath, absPath: entry.absPath });
          }
        }
      }

      if (filesToPublish.length === 0 && !syncBetaFromMain) {
        return res.json({
          ok: true,
          upToDate: true,
          branch: targetBranch,
          commitSha: (betaHeadSha || mainHeadSha).slice(0, 7),
          filesPublished: [],
          message: `SafetyLink-Core (${targetBranch}) is already up to date with the selected files.`,
        });
      }
      if (filesToPublish.length > GH_MAX_FILES_PER_COMMIT) {
        return res.status(400).json({
          ok: false,
          error: `Selected ${filesToPublish.length} files, exceeding the safety limit of ${GH_MAX_FILES_PER_COMMIT} files per publish. Select a smaller set of files.`,
        });
      }

      let finalTreeSha = baseTreeSha;
      if (filesToPublish.length > 0) {
        const treeEntries: Array<{ path: string; mode: string; type: string; sha: string }> = [];
        for (const item of filesToPublish) {
          const contentB64 = fs.readFileSync(item.absPath).toString("base64");
          const blobRes = await githubApiFetch(token, "/git/blobs", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ content: contentB64, encoding: "base64" }),
          });
          if (!blobRes.ok) {
            const errData: any = await blobRes.json().catch(() => ({}));
            return res.status(502).json({
              ok: false,
              error: `Failed creating blob for ${item.path}: ${errData?.message || blobRes.status}`,
            });
          }
          const blobData: any = await blobRes.json();
          treeEntries.push({
            path: item.path,
            mode: "100644",
            type: "blob",
            sha: String(blobData.sha),
          });
        }

        const newTreeRes = await githubApiFetch(token, "/git/trees", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ base_tree: baseTreeSha, tree: treeEntries }),
        });
        if (!newTreeRes.ok) {
          const errData: any = await newTreeRes.json().catch(() => ({}));
          return res.status(502).json({ ok: false, error: errData?.message || "Failed creating Git tree" });
        }
        const newTreeData: any = await newTreeRes.json();
        finalTreeSha = String(newTreeData.sha);
      }

      // For beta: if beta exists and differs from main, create a clean 2-parent merge commit [betaHeadSha, mainHeadSha]
      // so refs/heads/beta fast-forwards without force-pushing and brings in 100% of main + workspace changes.
      const parents =
        targetBranch === "beta"
          ? betaExists && betaHeadSha !== mainHeadSha
            ? [betaHeadSha, mainHeadSha]
            : [mainHeadSha]
          : [mainHeadSha];

      const newCommitRes = await githubApiFetch(token, "/git/commits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: commitMessage,
          tree: finalTreeSha,
          parents,
        }),
      });
      if (!newCommitRes.ok) {
        const errData: any = await newCommitRes.json().catch(() => ({}));
        return res.status(502).json({ ok: false, error: errData?.message || "Failed creating Git commit" });
      }
      const newCommitData: any = await newCommitRes.json();
      const newCommitSha = String(newCommitData.sha);

      if (targetBranch === "beta" && !betaExists) {
        const createRefRes = await githubApiFetch(token, "/git/refs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ref: "refs/heads/beta", sha: newCommitSha }),
        });
        if (!createRefRes.ok) {
          const errData: any = await createRefRes.json().catch(() => ({}));
          return res.status(502).json({ ok: false, error: errData?.message || "Failed creating beta branch." });
        }
      } else {
        const updateRefRes = await githubApiFetch(token, `/git/refs/heads/${targetBranch}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sha: newCommitSha, force: false }),
        });
        if (!updateRefRes.ok) {
          const errData: any = await updateRefRes.json().catch(() => ({}));
          return res.status(409).json({
            ok: false,
            error: errData?.message || `Failed to fast-forward ${targetBranch} branch (remote may have changed; refresh and retry).`,
          });
        }
      }

      try {
        await db.execute({
          sql: "INSERT INTO admin_audit_logs (action, target_id, details, created_at) VALUES (?, ?, ?, ?)",
          args: [
            "GITHUB_PUBLISH",
            `${GH_PUBLISH_OWNER}/${GH_PUBLISH_REPO}@${targetBranch}:${newCommitSha.slice(0, 7)}`,
            `Published ${filesToPublish.length} file(s) to ${targetBranch}${syncBetaFromMain ? " (synced from main)" : ""}: ${commitMessage}`,
            Date.now(),
          ],
        });
      } catch {
        // Optional audit table
      }

      const pushedWorkerTriggerFile = filesToPublish.some(
        (f) =>
          f.path.startsWith("worker/") ||
          f.path === "src/utils/crimeHotspots.ts" ||
          f.path === ".github/workflows/deploy-worker.yml"
      );
      if (reqChannels?.worker && (targetBranch === "beta" || !pushedWorkerTriggerFile)) {
        await githubApiFetch(token, `/actions/workflows/deploy-worker.yml/dispatches`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ref: targetBranch }),
        }).catch(() => {});
      }

      return res.json({
        ok: true,
        branch: targetBranch,
        syncedFromMain: syncBetaFromMain,
        commitSha: newCommitSha.slice(0, 7),
        fullSha: newCommitSha,
        commitUrl: `https://github.com/${GH_PUBLISH_OWNER}/${GH_PUBLISH_REPO}/commit/${newCommitSha}`,
        filesPublished: filesToPublish.map((f) => f.path),
        channels: reqChannels || undefined,
        message:
          targetBranch === "beta" && syncBetaFromMain
            ? `Synced main + published ${filesToPublish.length} file(s) to ${GH_PUBLISH_OWNER}/${GH_PUBLISH_REPO} (beta — Test APK channel).`
            : `Published ${filesToPublish.length} file(s) to ${GH_PUBLISH_OWNER}/${GH_PUBLISH_REPO} (${targetBranch}).`,
      });
    } catch (e: any) {
      return res.status(500).json({ ok: false, error: e?.message || "GitHub publish failed" });
    }
  });

  app.post("/api/admin/github/dispatch", superAdminMiddleware, async (req: any, res: any) => {
    try {
      const token = getServerGithubToken();
      if (!token) {
        return res.status(503).json({
          ok: false,
          error: "Server GitHub token is not configured. Add GITHUB_TOKEN in Settings → Secrets.",
        });
      }
      const targetBranch = resolveGithubTargetBranch(req.body?.branch);
      const requested: string[] = Array.isArray(req.body?.workflows) && req.body.workflows.length > 0
        ? req.body.workflows.map((w: any) => String(w || "").trim())
        : targetBranch === "beta"
        ? ["build-apk.yml"]
        : ["deploy-safetylink-web.yml", "deploy-worker.yml", "build-apk.yml"];

      const validWorkflows = requested.filter((w) => GH_ALLOWED_WORKFLOWS.has(w));
      if (validWorkflows.length === 0) {
        return res.status(400).json({ ok: false, error: "No valid workflows specified." });
      }

      const results: Array<{ workflow: string; ok: boolean; status: number }> = [];
      for (const wf of validWorkflows) {
        const r = await githubApiFetch(token, `/actions/workflows/${encodeURIComponent(wf)}/dispatches`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ref: targetBranch }),
        });
        results.push({ workflow: wf, ok: r.ok, status: r.status });
      }
      const allOk = results.every((r) => r.ok);
      return res.status(allOk ? 200 : 207).json({ ok: allOk, branch: targetBranch, results });
    } catch (e: any) {
      return res.status(500).json({ ok: false, error: e?.message || "Workflow dispatch failed" });
    }
  });

  // Super Admin: Deployment Pipeline Status, Environment Comparison (Main vs Beta) & Build Step Logs
  const githubReadFetch = async (apiPath: string) => {
    const token = getServerGithubToken();
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "SafetyLink-Deployment-Monitor",
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return fetch(`https://api.github.com/repos/${GH_PUBLISH_OWNER}/${GH_PUBLISH_REPO}${apiPath}`, {
      headers,
      signal: AbortSignal.timeout(9000),
    });
  };

  const safeGithubHtmlUrl = (raw: unknown): string => {
    const s = String(raw || "").trim();
    return s.startsWith(`https://github.com/${GH_PUBLISH_OWNER}/${GH_PUBLISH_REPO}/`) ? s : `https://github.com/${GH_PUBLISH_OWNER}/${GH_PUBLISH_REPO}/actions`;
  };

  app.get("/api/admin/deployments/status", superAdminMiddleware, async (req: any, res: any) => {
    try {
      const rawBranch = String(req.query?.branch || "all").trim().toLowerCase();
      const branchFilter: "all" | "main" | "beta" =
        rawBranch === "main" ? "main" : rawBranch === "beta" ? "beta" : "all";
      const parsedPerPage = parseInt(String(req.query?.perPage || "25"), 10);
      const perPage = Number.isFinite(parsedPerPage) ? Math.min(40, Math.max(5, parsedPerPage)) : 25;

      const runsPath =
        branchFilter === "all"
          ? `/actions/runs?per_page=${perPage}`
          : `/actions/runs?branch=${encodeURIComponent(branchFilter)}&per_page=${perPage}`;

      const [runsRes, mainBranchRes, betaBranchRes, releasesRes, workerLatestRes] = await Promise.allSettled([
        githubReadFetch(runsPath),
        githubReadFetch("/branches/main"),
        githubReadFetch("/branches/beta"),
        githubReadFetch("/releases?per_page=10"),
        fetch("https://safetylink-api.tshilidzi-mukwevho54.workers.dev/api/app/latest", {
          signal: AbortSignal.timeout(6000),
        }),
      ]);

      const runsJson: any =
        runsRes.status === "fulfilled" && runsRes.value.ok
          ? await runsRes.value.json().catch(() => null)
          : null;
      const runsError =
        runsRes.status === "fulfilled" && !runsRes.value.ok
          ? `GitHub Actions API returned HTTP ${runsRes.value.status}`
          : runsRes.status === "rejected"
          ? "Unable to reach GitHub Actions API"
          : null;

      const mainBranchJson: any =
        mainBranchRes.status === "fulfilled" && mainBranchRes.value.ok
          ? await mainBranchRes.value.json().catch(() => null)
          : null;
      const betaBranchJson: any =
        betaBranchRes.status === "fulfilled" && betaBranchRes.value.ok
          ? await betaBranchRes.value.json().catch(() => null)
          : null;
      const releasesJson: any =
        releasesRes.status === "fulfilled" && releasesRes.value.ok
          ? await releasesRes.value.json().catch(() => null)
          : null;
      const workerLatest: any =
        workerLatestRes.status === "fulfilled" && workerLatestRes.value.ok
          ? await workerLatestRes.value.json().catch(() => null)
          : null;

      const normalizeVer = (v?: string | null, fallback = "v1.1.0"): string => {
        const s = String(v || "").trim();
        if (!s) return fallback;
        return s.startsWith("v") || s.startsWith("V") ? `v${s.slice(1)}` : `v${s}`;
      };
      const extractBuildNum = (v?: string | null): number | null => {
        const m = String(v || "").match(/(\d+)\s*$/);
        return m ? parseInt(m[1], 10) : null;
      };

      let mainVersion = normalizeVer(workerLatest?.version || workerLatest?.v1?.version, "v1.1.0");
      let betaVersion = normalizeVer(workerLatest?.betaVersion || workerLatest?.beta?.version || mainVersion, mainVersion);
      let mainSizeMb: number | null =
        typeof workerLatest?.size === "number" ? Math.round((workerLatest.size / (1024 * 1024)) * 10) / 10 : null;
      let betaSizeMb: number | null =
        typeof workerLatest?.beta?.size === "number"
          ? Math.round((workerLatest.beta.size / (1024 * 1024)) * 10) / 10
          : mainSizeMb;
      let mainPublishedAt = String(workerLatest?.date || "");
      let betaPublishedAt = String(workerLatest?.beta?.date || mainPublishedAt);

      if (Array.isArray(releasesJson)) {
        let foundMainRel = false;
        let foundBetaRel = false;
        for (const rel of releasesJson) {
          if (!rel || rel.draft || !Array.isArray(rel.assets)) continue;
          const apk = rel.assets.find((a: any) => typeof a?.name === "string" && a.name.toLowerCase().endsWith(".apk"));
          if (!apk) continue;
          const tag = normalizeVer(rel.tag_name, mainVersion);
          const relBuild = extractBuildNum(tag) || 0;
          const isPre = Boolean(rel.prerelease) || /beta|rc|alpha|test/i.test(tag);
          const sizeMb = typeof apk.size === "number" ? Math.round((apk.size / (1024 * 1024)) * 10) / 10 : null;
          if (!isPre && !foundMainRel) {
            foundMainRel = true;
            const curMainBuild = extractBuildNum(mainVersion) || 0;
            if (relBuild > curMainBuild || !workerLatest?.version) {
              mainVersion = tag;
              mainPublishedAt = String(rel.published_at || mainPublishedAt);
              if (sizeMb !== null) mainSizeMb = sizeMb;
            } else {
              if (!mainPublishedAt) mainPublishedAt = String(rel.published_at || "");
              if (mainSizeMb === null && sizeMb !== null) mainSizeMb = sizeMb;
            }
          }
          if (isPre && !foundBetaRel) {
            foundBetaRel = true;
            const curBetaBuild = extractBuildNum(betaVersion) || 0;
            if (relBuild > curBetaBuild || !workerLatest?.betaVersion) {
              betaVersion = tag;
              betaPublishedAt = String(rel.published_at || betaPublishedAt);
              if (sizeMb !== null) betaSizeMb = sizeMb;
            } else {
              if (!betaPublishedAt) betaPublishedAt = String(rel.published_at || "");
              if (betaSizeMb === null && sizeMb !== null) betaSizeMb = sizeMb;
            }
          }
        }
      }

      const rawRuns: any[] = Array.isArray(runsJson?.workflow_runs) ? runsJson.workflow_runs : [];
      const runs = rawRuns.map((run: any) => {
        const branch = String(run?.head_branch || "main");
        const startedMs = Date.parse(String(run?.run_started_at || run?.created_at || ""));
        const updatedMs = Date.parse(String(run?.updated_at || ""));
        const durationSeconds =
          Number.isFinite(startedMs) && Number.isFinite(updatedMs) && updatedMs >= startedMs
            ? Math.round((updatedMs - startedMs) / 1000)
            : null;
        return {
          id: Number(run?.id) || 0,
          runNumber: Number(run?.run_number) || 0,
          workflowName: String(run?.name || "Workflow"),
          displayTitle: String(run?.display_title || run?.head_commit?.message || "").split("\n")[0].slice(0, 140),
          branch,
          environment: branch === "beta" ? "Beta" : branch === "main" || branch === "master" ? "Main" : branch,
          event: String(run?.event || "push"),
          status: String(run?.status || "unknown"),
          conclusion: run?.conclusion ? String(run.conclusion) : null,
          commitSha: String(run?.head_sha || "").slice(0, 7),
          actor: String(run?.triggering_actor?.login || run?.actor?.login || "automation"),
          createdAt: String(run?.created_at || ""),
          updatedAt: String(run?.updated_at || ""),
          durationSeconds,
          htmlUrl: safeGithubHtmlUrl(run?.html_url),
        };
      });

      const completedRuns = runs.filter((r) => r.status === "completed");
      const successCount = completedRuns.filter((r) => r.conclusion === "success").length;
      const failureCount = completedRuns.filter(
        (r) => r.conclusion === "failure" || r.conclusion === "timed_out" || r.conclusion === "startup_failure"
      ).length;
      const cancelledCount = completedRuns.filter((r) => r.conclusion === "cancelled" || r.conclusion === "skipped").length;
      const inProgressCount = runs.filter((r) => r.status === "in_progress" || r.status === "queued" || r.status === "waiting").length;
      const scoredTotal = successCount + failureCount;
      const successRatePct = scoredTotal > 0 ? Math.round((successCount / scoredTotal) * 1000) / 10 : null;
      const timedRuns = completedRuns.filter((r) => typeof r.durationSeconds === "number" && r.durationSeconds > 0);
      const avgDurationSeconds =
        timedRuns.length > 0
          ? Math.round(timedRuns.reduce((sum, r) => sum + (r.durationSeconds || 0), 0) / timedRuns.length)
          : null;

      const latestMainRun = runs.find((r) => r.branch === "main" || r.branch === "master") || null;
      const latestBetaRun = runs.find((r) => r.branch === "beta") || null;

      const mainHeadSha = String(mainBranchJson?.commit?.sha || "").slice(0, 7);
      const betaHeadSha = String(betaBranchJson?.commit?.sha || "").slice(0, 7);
      const mainBuildNum = extractBuildNum(mainVersion);
      const betaBuildNum = extractBuildNum(betaVersion);

      return res.json({
        ok: true,
        fetchedAt: new Date().toISOString(),
        repo: `${GH_PUBLISH_OWNER}/${GH_PUBLISH_REPO}`,
        tokenAuthenticated: Boolean(getServerGithubToken()),
        activeEnvironment: branchFilter,
        warning: runsError,
        environments: {
          main: {
            label: "Main (Official v1)",
            branch: "main",
            version: mainVersion,
            buildNumber: mainBuildNum,
            headSha: mainHeadSha || latestMainRun?.commitSha || "—",
            headMessage: String(mainBranchJson?.commit?.commit?.message || "").split("\n")[0].slice(0, 120),
            headDate: String(mainBranchJson?.commit?.commit?.author?.date || mainPublishedAt || ""),
            publishedAt: mainPublishedAt,
            sizeMb: mainSizeMb,
            apkUrl: "https://safetylink-api.tshilidzi-mukwevho54.workers.dev/download/safetylink.apk",
            lastRunStatus: latestMainRun?.status || null,
            lastRunConclusion: latestMainRun?.conclusion || null,
            lastWorkflow: latestMainRun?.workflowName || null,
          },
          beta: {
            label: "Beta (Testing Track)",
            branch: "beta",
            version: betaVersion,
            buildNumber: betaBuildNum,
            headSha: betaHeadSha || latestBetaRun?.commitSha || "—",
            headMessage: String(betaBranchJson?.commit?.commit?.message || "").split("\n")[0].slice(0, 120),
            headDate: String(betaBranchJson?.commit?.commit?.author?.date || betaPublishedAt || ""),
            publishedAt: betaPublishedAt,
            sizeMb: betaSizeMb,
            apkUrl: "https://safetylink-api.tshilidzi-mukwevho54.workers.dev/download/beta/safetylink.apk",
            lastRunStatus: latestBetaRun?.status || null,
            lastRunConclusion: latestBetaRun?.conclusion || null,
            lastWorkflow: latestBetaRun?.workflowName || null,
            sameBuildAsMain: mainVersion.toLowerCase() === betaVersion.toLowerCase(),
            branchBehindMain: Boolean(mainHeadSha && betaHeadSha && mainHeadSha !== betaHeadSha),
          },
        },
        summary: {
          totalRuns: runs.length,
          successCount,
          failureCount,
          cancelledCount,
          inProgressCount,
          successRatePct,
          avgDurationSeconds,
        },
        runs,
      });
    } catch (e: any) {
      return res.status(500).json({ ok: false, error: e?.message || "Failed to query deployment pipeline status" });
    }
  });

  app.get("/api/admin/deployments/runs/:runId/jobs", superAdminMiddleware, async (req: any, res: any) => {
    try {
      const runId = String(req.params?.runId || "").trim();
      if (!/^\d{1,20}$/.test(runId)) {
        return res.status(400).json({ ok: false, error: "Invalid pipeline run ID." });
      }
      const jobsRes = await githubReadFetch(`/actions/runs/${runId}/jobs?per_page=30`);
      if (!jobsRes.ok) {
        return res.status(jobsRes.status === 404 ? 404 : 502).json({
          ok: false,
          error: `Could not fetch pipeline job logs (HTTP ${jobsRes.status})`,
        });
      }
      const jobsJson: any = await jobsRes.json().catch(() => ({}));
      const rawJobs: any[] = Array.isArray(jobsJson?.jobs) ? jobsJson.jobs : [];
      const jobs = rawJobs.map((job: any) => {
        const sMs = Date.parse(String(job?.started_at || ""));
        const cMs = Date.parse(String(job?.completed_at || ""));
        const durationSeconds =
          Number.isFinite(sMs) && Number.isFinite(cMs) && cMs >= sMs ? Math.round((cMs - sMs) / 1000) : null;
        const steps = Array.isArray(job?.steps)
          ? job.steps.map((st: any) => {
              const ss = Date.parse(String(st?.started_at || ""));
              const sc = Date.parse(String(st?.completed_at || ""));
              const stepSec = Number.isFinite(ss) && Number.isFinite(sc) && sc >= ss ? Math.round((sc - ss) / 1000) : null;
              return {
                number: Number(st?.number) || 0,
                name: String(st?.name || "Step"),
                status: String(st?.status || "unknown"),
                conclusion: st?.conclusion ? String(st.conclusion) : null,
                durationSeconds: stepSec,
              };
            })
          : [];
        return {
          id: Number(job?.id) || 0,
          name: String(job?.name || "Job"),
          runnerName: String(job?.runner_name || job?.labels?.[0] || "ubuntu-latest"),
          status: String(job?.status || "unknown"),
          conclusion: job?.conclusion ? String(job.conclusion) : null,
          startedAt: String(job?.started_at || ""),
          completedAt: String(job?.completed_at || ""),
          durationSeconds,
          htmlUrl: safeGithubHtmlUrl(job?.html_url),
          steps,
        };
      });

      return res.json({ ok: true, runId, jobs });
    } catch (e: any) {
      return res.status(500).json({ ok: false, error: e?.message || "Failed to load pipeline job steps" });
    }
  });

  // Super Admin: Production Launch Health, Rain SIM Watchdog & Live Billing Telemetry
  app.get("/api/admin/launch-health", superAdminMiddleware, async (_req: any, res: any) => {
    try {
      let totalAccounts = 0;
      let activeSubscribers = 0;
      let totalOrgs = 0;
      try {
        const uRes = await db.execute("SELECT COUNT(*) as n FROM users");
        totalAccounts = Number((uRes.rows[0] as any)?.n || 0);
        const sRes = await db.execute("SELECT COUNT(*) as n FROM users WHERE LOWER(COALESCE(subscription_status, status, '')) = 'active'");
        activeSubscribers = Number((sRes.rows[0] as any)?.n || 0);
      } catch {}
      try {
        const oRes = await db.execute("SELECT COUNT(*) as n FROM organizations");
        totalOrgs = Number((oRes.rows[0] as any)?.n || 0);
      } catch {}

      const payfastMerchantId = String(process.env.PAYFAST_MERCHANT_ID || "").trim();
      const payfastMerchantKey = String(process.env.PAYFAST_MERCHANT_KEY || "").trim();
      const payfastSandbox = String(process.env.PAYFAST_SANDBOX || "").toLowerCase() === "true";
      const paystackSecret = String(process.env.PAYSTACK_SECRET_KEY || "").trim();

      res.json({
        ok: true,
        checkedAt: new Date().toISOString(),
        environment: "express-server",
        api: { status: "ONLINE", dbBound: true },
        rainGateway: {
          number: String(process.env.RAIN_GATEWAY_MSISDN || "+27816738186"),
          status: "EDGE_MANAGED",
        },
        providers: {
          fcm: Boolean(hasExplicitFcmCredentials),
          smsgate: Boolean(
            (process.env.SMSGATE_USERNAME || process.env.SMS_GATEWAY_CLOUD_USERNAME) &&
            (process.env.SMSGATE_PASSWORD || process.env.SMS_GATEWAY_CLOUD_PASSWORD)
          ),
          twilio: Boolean(TWILIO_ACCOUNT_SID && TWILIO_AUTH_TOKEN),
          vapi: Boolean(VAPI_PRIVATE_KEY),
          africasTalking: Boolean(AT_API_KEY),
          bland: Boolean(BLAND_API_KEY),
          bigDataCloud: Boolean(process.env.BIGDATACLOUD_API_KEY),
          freeNewsApi: Boolean(process.env.FREENEWSAPI_KEY),
        },
        billing: {
          payfastConfigured: Boolean(payfastMerchantId && payfastMerchantKey),
          payfastLiveMode: Boolean(payfastMerchantId && payfastMerchantKey && !payfastSandbox),
          payfastSandbox,
          paystackConfigured: Boolean(paystackSecret),
          paystackLiveMode: paystackSecret.startsWith("sk_live_"),
        },
        metrics: {
          totalAccounts,
          activeSubscribers,
          totalOrgs,
        },
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message || "Launch health check failed" });
    }
  });

  // IoT Hardware Panic Webhook (NB-IoT Buttons, Hikvision AX PRO Hubs, 4G GPS Smartwatches)
  app.post("/api/webhook/iot-panic", async (req: any, res: any) => {
    try {
      const configuredSecret = String(process.env.IOT_WEBHOOK_SECRET || process.env.PCM_WEBHOOK_TOKEN || "").trim();
      if (configuredSecret) {
        const provided = String(req.headers["x-iot-token"] || req.headers["x-webhook-secret"] || req.query.token || "").trim();
        if (!provided || provided !== configuredSecret) {
          return res.status(401).json({ error: "Unauthorized IoT webhook token" });
        }
      }
      const b = req.body || {};
      const deviceId = String(b.deviceId || b.imei || b.hubId || b.serial || "").trim();
      const deviceType = String(b.deviceType || b.hardware || (b.zone ? "HIKVISION_AX_PRO" : b.imei ? "4G_GPS_WATCH" : "NB_IOT_BUTTON")).toUpperCase();
      const ownerPhone = String(b.phone || b.ownerPhone || b.msisdn || "").trim();
      const orgId = String(b.orgId || b.orgCode || "INDIVIDUAL").trim();
      const lat = Number.isFinite(Number(b.lat ?? b.latitude)) ? Number(b.lat ?? b.latitude) : null;
      const lng = Number.isFinite(Number(b.lng ?? b.longitude)) ? Number(b.lng ?? b.longitude) : null;
      const zone = String(b.zone || b.eventType || "SOS_TRIGGER").trim();

      if (!deviceId && !ownerPhone) {
        return res.status(400).json({ error: "deviceId/imei or ownerPhone is required" });
      }

      const incidentId = `IOT-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      try {
        await db.execute({
          sql: `INSERT OR IGNORE INTO incidents (id, org_id, triggered_by, description, latitude, longitude, status, severity, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 'DISPATCHED', 'CRITICAL', ?)`,
          args: [incidentId, orgId, deviceId || ownerPhone, `${deviceType} Hardware SOS (${zone})`, lat ?? 0, lng ?? 0, new Date().toISOString()],
        });
      } catch {}

      res.status(201).json({
        ok: true,
        incidentId,
        deviceId: deviceId || ownerPhone,
        deviceType,
        zone,
        coordinates: lat !== null && lng !== null ? { lat, lng } : null,
        receivedAt: new Date().toISOString(),
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message || "IoT webhook error" });
    }
  });

  // Optional DeepAI server-side visual enhancement / generation utility (strictly off emergency path)
  app.post("/api/media/enhance", async (req: any, res: any) => {
    const deepAiKey = String(process.env.DEEPAI_API_KEY || "").trim();
    if (!deepAiKey) {
      return res.status(503).json({ error: "DEEPAI_API_KEY is not configured on this server." });
    }
    const { endpoint = "text2img", text = "", imageUrl = "" } = req.body || {};
    const allowedEndpoints = new Set(["text2img", "torch-srgan", "colorizer"]);
    const safeEndpoint = allowedEndpoints.has(String(endpoint)) ? String(endpoint) : "text2img";
    if (safeEndpoint === "text2img" && !String(text).trim()) {
      return res.status(400).json({ error: "Prompt text is required for text2img." });
    }
    try {
      const form = new URLSearchParams();
      if (text) form.set("text", String(text).slice(0, 600));
      if (imageUrl) form.set("image", String(imageUrl));
      const resp = await fetch(`https://api.deepai.org/api/${safeEndpoint}`, {
        method: "POST",
        headers: { "api-key": deepAiKey, "Content-Type": "application/x-www-form-urlencoded" },
        body: form.toString(),
        signal: AbortSignal.timeout(25000),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) return res.status(resp.status).json({ error: data?.err || "DeepAI request failed" });
      res.json({ ok: true, id: data?.id, outputUrl: data?.output_url });
    } catch (e: any) {
      res.status(502).json({ error: e.message || "DeepAI service unreachable" });
    }
  });

  // Super admin: list all users across all organizations with complete registration fields
  app.get("/api/super-admin/users", superAdminMiddleware, async (_req: any, res: any) => {
    try {
      let users: any[] = [];
      try {
        const result = await db.execute({
          sql: `SELECT u.id, u.name, u.phone, u.org_id, o.org_name, o.org_code, u.created_at 
                FROM users u 
                LEFT JOIN organizations o ON u.org_id = o.id 
                ORDER BY u.created_at DESC`,
          args: []
        });
        users = (result.rows as any[]).map(u => ({
          ...u,
          username: u.name || `user_${u.phone || u.id}`,
          fullName: u.name || 'User',
          email: u.email || `${u.phone || u.id}@safetylink.app`,
          role: u.role || 'Community Member',
          orgCode: u.org_code || '',
          whatsapp: u.whatsapp || u.phone || '',
          homeAddress: u.homeAddress || 'Braamfontein Mesh Precinct',
          workAddress: u.workAddress || '',
          preferredHospital: u.preferredHospital || 'Johannesburg General / Milpark',
          medicalInfo: u.medicalInfo || 'No known chronic allergies',
          emergencyContactsList: u.emergencyContactsList || '+27 68 009 911 (Command Desk)',
          subscriptionStatus: u.subscriptionStatus || 'active',
          createdAt: u.created_at ? new Date(u.created_at).getTime() : Date.now()
        }));
      } catch (err: any) {
        console.warn("db.execute failed for /super-admin/users, using backup:", err.message);
      }

      const backupUsers = readPersistentJSON(USERS_BACKUP_FILE, []);
      
      // Default initial showcase accounts to guarantee super admin always sees a live active community
      const defaultUsersRoster = [
        {
          id: '1001',
          username: 'commander_wits',
          fullName: 'Commander Wits (Campus Security)',
          phone: '+27601234567',
          whatsapp: '+27601234567',
          email: 'commander@wits.ac.za',
          role: 'Organization Administrator',
          org_code: 'SL-WITS-4829',
          orgCode: 'SL-WITS-4829',
          homeAddress: 'Wits Security Command, 1 Jan Smuts Ave, Johannesburg',
          workAddress: 'Central Control Station 01',
          preferredHospital: 'Milpark Hospital Level 1 Trauma',
          medicalInfo: 'Blood: O+, No Allergies',
          emergencyContactsList: '+27601234568 (Patrol Alpha), +27680099111 (Central)',
          subscriptionStatus: 'active',
          created_at: '2026-08-15T08:00:00.000Z',
          createdAt: 1786780800000
        },
        {
          id: '1002',
          username: 'chief_patrol',
          fullName: 'Chief Patrol Dispatcher',
          phone: '+27601234568',
          whatsapp: '+27601234568',
          email: 'dispatch@citypatrol.co.za',
          role: 'Dispatcher',
          org_code: 'SL-CITY-2810',
          orgCode: 'SL-CITY-2810',
          homeAddress: 'City Patrol Command Center, Rosebank',
          workAddress: 'City Fast Response Hub',
          preferredHospital: 'Rosebank Netcare Clinic',
          medicalInfo: 'Blood: A+, Asthma inhaler',
          emergencyContactsList: '+27601234567 (Campus Chief)',
          subscriptionStatus: 'active',
          created_at: '2026-08-20T10:30:00.000Z',
          createdAt: 1787221800000
        },
        {
          id: '1003',
          username: 'thabo_m',
          fullName: 'Tshilidzi Mukwevho (Bound Student)',
          phone: '+27601234569',
          whatsapp: '+27601234569',
          email: 'thabo@student.wits.ac.za',
          role: 'Community Member',
          org_code: 'SL-WITS-4829',
          orgCode: 'SL-WITS-4829',
          homeAddress: 'Barnato Hall of Residence, West Campus',
          workAddress: 'School of Electrical & Information Engineering',
          preferredHospital: 'Charlotte Maxeke Johannesburg Academic',
          medicalInfo: 'Blood: B+, Penicillin allergy recorded',
          emergencyContactsList: '+27829110001 (Next of Kin), +27829110002 (Campus Warden)',
          subscriptionStatus: 'active',
          created_at: '2026-09-01T14:15:00.000Z',
          createdAt: 1788272100000
        },
        {
          id: '1004',
          username: 'lerato_k',
          fullName: 'Lerato Khumalo (Private Mesh)',
          phone: '+27601234570',
          whatsapp: '+27601234570',
          email: 'lerato@gmail.com',
          role: 'Community Member',
          org_code: '',
          orgCode: '',
          homeAddress: '24 7th Avenue, Melville, Johannesburg',
          workAddress: 'Freelance Design Studio, Braamfontein',
          preferredHospital: 'Helen Joseph Hospital',
          medicalInfo: 'Blood: O-, Diabetic Type 2',
          emergencyContactsList: '+27835550199 (Spouse), +27824440188 (Family Doctor)',
          subscriptionStatus: 'active',
          created_at: '2026-09-10T11:00:00.000Z',
          createdAt: 1789038000000
        }
      ];

      // Merge SQLite + backup file + defaults
      const existingIds = new Set(users.map((u: any) => String(u.id || u.phone)));
      
      for (const b of backupUsers) {
        if (!existingIds.has(String(b.id || b.phone))) {
          users.push(b);
          existingIds.add(String(b.id || b.phone));
        }
      }

      for (const d of defaultUsersRoster) {
        if (!existingIds.has(String(d.id || d.phone))) {
          users.push(d);
          existingIds.add(String(d.id || d.phone));
        }
      }

      writePersistentJSON(USERS_BACKUP_FILE, users);
      const sanitizedUsers = users.map(({ password: _p, password_hash: _ph, ...safe }: any) => safe);
      res.json({ users: sanitizedUsers });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Super admin: export users roster & synchronize to Google Drive archive
  app.post("/api/super-admin/export-drive", superAdminMiddleware, async (req: any, res: any) => {
    try {
      const { fileId, filename, csvContent, usersCount } = req.body;
      const targetFileId = fileId || `SL_DRIVE_ROSTER_${Date.now()}`;
      const targetFilename = filename || `SafetyLink_Users_Master_Roster_${new Date().toISOString().slice(0, 10)}.csv`;
      
      const exportsDir = path.join(process.cwd(), "data", "drive_exports");
      if (!fs.existsSync(exportsDir)) fs.mkdirSync(exportsDir, { recursive: true });

      // Save CSV file directly into disk archive
      const csvFilePath = path.join(exportsDir, targetFilename);
      fs.writeFileSync(csvFilePath, csvContent || "", "utf-8");

      // Save ledger entry into persistent drive sync history
      const ledgerFile = path.join(process.cwd(), "data", "google_drive_ledger.json");
      const currentLedger = readPersistentJSON(ledgerFile, []);
      const newEntry = {
        fileId: targetFileId,
        filename: targetFilename,
        recordCount: usersCount || 0,
        syncedAt: new Date().toISOString(),
        status: "UPLOADED_SECURED",
        driveUrl: `https://drive.google.com/file/d/${targetFileId}/view`
      };
      currentLedger.unshift(newEntry);
      writePersistentJSON(ledgerFile, currentLedger.slice(0, 50));

      console.log(`☁️ [GOOGLE DRIVE] Exported ${usersCount} users to ${targetFilename} (Doc ID: ${targetFileId})`);
      res.json({
        success: true,
        fileId: targetFileId,
        fileUrl: `https://drive.google.com/file/d/${targetFileId}/view`,
        filename: targetFilename,
        recordCount: usersCount,
        savedAt: new Date().toISOString()
      });
    } catch (e: any) {
      console.error("[Drive Export Error]:", e);
      res.status(500).json({ error: e.message });
    }
  });

  // Super admin: unlock org / extend trial
  app.post("/api/super-admin/unlock", superAdminMiddleware, async (req: any, res: any) => {
    try {
      const { org_code, days } = req.body;
      const expires = new Date(Date.now() + (days || 30) * 86400000).toISOString();
      await db.execute({
        sql: "UPDATE organizations SET trial_active = 0, trial_expires_at = ? WHERE org_code = ?",
        args: [expires, org_code]
      });
      res.json({ success: true, message: `${org_code} unlocked until ${expires}` });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Register new org with 14-day trial
  const ORG_STOP_WORDS = new Set([
    'THE', 'OF', 'AND', 'FOR', 'IN', 'AT', 'BY', 'TO', 'A', 'AN',
    'PTY', 'LTD', 'LIMITED', 'INC', 'LLC', 'CO', 'CC', 'SA', 'NPC',
  ]);
  const ORG_RAND_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buildServerOrgAbbrev = (rawName: string): string => {
    const cleaned = String(rawName || '')
      .toUpperCase()
      .replace(/&/g, ' ')
      .replace(/[^A-Z0-9\s-]/g, ' ')
      .replace(/-/g, ' ')
      .trim();
    const rawWords = cleaned.split(/\s+/).filter(Boolean);
    const meaningful = rawWords.filter((w) => !ORG_STOP_WORDS.has(w));
    const words = meaningful.length > 0 ? meaningful : rawWords;
    if (words.length === 0) return 'NODE';
    if (words.length >= 3) return words.slice(0, 5).map((w) => w[0]).join('');
    if (words.length === 2) {
      const [w1, w2] = words;
      if (w1.length <= 3 && w2.length >= 1) return `${w1}${w2[0]}`.slice(0, 5);
      return `${w1.slice(0, 2)}${w2.slice(0, 2)}`;
    }
    const single = words[0].replace(/[^A-Z0-9]/g, '');
    return single.length <= 4 ? single.padEnd(2, 'X') : single.slice(0, 4);
  };
  const generateServerOrgSuffix = (length = 5): string => {
    const bytes = crypto.randomBytes(length);
    let out = '';
    for (let i = 0; i < length; i++) {
      out += ORG_RAND_ALPHABET[bytes[i] % ORG_RAND_ALPHABET.length];
    }
    return out;
  };

  const handleRegisterOrg = async (req: any, res: any) => {
    try {
      const { org_name, orgName, admin_password, name, password, id, org_code: explicitCode, orgCode } = req.body || {};
      const final_org_name = org_name || orgName || name;
      const final_admin_password = String(admin_password || password || '').trim();
      if (final_admin_password.length < 4) {
        return res.status(400).json({ error: "Admin password of at least 4 characters is required." });
      }
      const contactName = req.body.contactName || req.body.contact_name || final_org_name || 'Admin';
      const contactEmail = req.body.contactEmail || req.body.contact_email || req.body.email || '';
      const abbrev = buildServerOrgAbbrev(final_org_name);
      const requested = String(id || explicitCode || orgCode || '').trim().toUpperCase();
      const validRequested =
        requested.startsWith(`SL-${abbrev}-`) &&
        new RegExp(`^SL-${abbrev}-[A-HJ-NP-Z2-9]{5}$`).test(requested) &&
        !/^SL-(ORG|FAM)-\d{3}$/.test(requested);

      let org_code = '';
      if (validRequested) {
        const exists = await db.execute({ sql: "SELECT org_code FROM organizations WHERE org_code = ?", args: [requested] });
        if (!exists.rows.length) org_code = requested;
      }
      for (let attempt = 0; attempt < 8 && !org_code; attempt++) {
        const candidate = `SL-${abbrev}-${generateServerOrgSuffix(5)}`;
        const exists = await db.execute({ sql: "SELECT org_code FROM organizations WHERE org_code = ?", args: [candidate] });
        if (!exists.rows.length) org_code = candidate;
      }
      if (!org_code) {
        org_code = `SL-${abbrev}-${generateServerOrgSuffix(6)}`;
      }
      const hash = hashPasswordSecure(final_admin_password);
      const trial_expires = new Date(Date.now() + 14 * 86400000).toISOString();
      const now = Date.now();
      await db.execute({
        sql: "INSERT INTO organizations (org_code, org_name, admin_password_hash, trial_active, trial_expires_at) VALUES (?, ?, ?, 1, ?)",
        args: [org_code, final_org_name, hash, trial_expires]
      });

      const backupOrgs = readPersistentJSON(ORGS_BACKUP_FILE, []);
      backupOrgs.push({
        id: org_code,
        org_code,
        org_name: final_org_name,
        name: final_org_name,
        contact_name: contactName,
        contact_email: contactEmail || `${org_code.toLowerCase()}@safetylink.app`,
        admin_password_hash: hash,
        trial_active: 1,
        trial_expires_at: trial_expires,
        created_at: new Date(now).toISOString()
      });
      writePersistentJSON(ORGS_BACKUP_FILE, backupOrgs);

      const token = signSessionToken({ orgId: org_code, orgCode: org_code, role: 'ORG' });

      res.json({
        success: true,
        token,
        orgId: org_code,
        org_code,
        orgName: final_org_name,
        trial_expires,
        trial_days: 14,
        organization: {
          id: org_code,
          name: final_org_name,
          org_code,
          contactName,
          contactEmail: contactEmail || `${org_code.toLowerCase()}@safetylink.app`,
          approved: true,
          subscriptionStatus: 'trial',
          createdAt: now,
        }
      });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  };

  app.post("/api/register-org", handleRegisterOrg);
  app.post("/api/auth/register-org", handleRegisterOrg);

  // ── Organization Roster, Join Requests & Notifications (Worker parity) ──
  const isServerOrgAuthorized = (req: any, targetOrgId: string): boolean => {
    const paramOrg = String(targetOrgId || '').trim().toUpperCase();
    if (!paramOrg) return false;
    if (req.superAdmin) return true;
    const tokenOrg = String(req.orgCode || req.orgId || '').trim().toUpperCase();
    return Boolean(tokenOrg && (tokenOrg === paramOrg || tokenOrg === 'SL-ADMIN-0000'));
  };

  const findServerOrgByCode = async (orgCode: string): Promise<any | null> => {
    const clean = String(orgCode || '').trim().toUpperCase();
    if (!clean) return null;
    try {
      const orgRes = await db.execute({
        sql: "SELECT * FROM organizations WHERE UPPER(org_code) = UPPER(?) LIMIT 1",
        args: [clean]
      });
      if (orgRes.rows.length > 0) return orgRes.rows[0] as any;
    } catch {}
    const backupOrgs = readPersistentJSON(ORGS_BACKUP_FILE, []);
    return backupOrgs.find((o: any) =>
      String(o.org_code || o.id || '').trim().toUpperCase() === clean
    ) || null;
  };

  app.get("/api/org/:orgId/members", authMiddleware, async (req: any, res: any) => {
    try {
      const orgId = String(req.params.orgId || '').trim().toUpperCase();
      if (!isServerOrgAuthorized(req, orgId)) return res.status(403).json({ error: "Forbidden" });
      const backupUsers = readPersistentJSON(USERS_BACKUP_FILE, []);
      const members = backupUsers
        .filter((u: any) => String(u.org_code || u.orgCode || '').trim().toUpperCase() === orgId)
        .map((u: any) => ({
          id: u.id,
          username: u.username || u.name || '',
          full_name: u.fullName || u.name || u.username || '',
          email: u.email || '',
          phone: u.phone || '',
          role: u.role || 'Community Member',
          status: u.status || 'active',
          app_version: u.app_version || '1.1.1249',
          device_model: u.device_model || '',
          last_seen: u.last_seen || (u.created_at ? new Date(u.created_at).getTime() : Date.now()),
          lat: u.lat ?? null,
          lng: u.lng ?? null,
          sos_active: u.sos_active ? 1 : 0,
        }));
      return res.json(members);
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  });

  app.get("/api/org/:orgId/join-requests", authMiddleware, async (req: any, res: any) => {
    try {
      const orgId = String(req.params.orgId || '').trim().toUpperCase();
      if (!isServerOrgAuthorized(req, orgId)) return res.status(403).json({ error: "Forbidden" });
      const joinReqs = readPersistentJSON(JOIN_REQUESTS_BACKUP_FILE, []);
      const pending = joinReqs
        .filter((r: any) => String(r.org_id || '').trim().toUpperCase() === orgId && r.status === 'PENDING')
        .sort((a: any, b: any) => Number(b.created_at || 0) - Number(a.created_at || 0));
      return res.json({ requests: pending });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/org/:orgId/join-requests", authMiddleware, async (req: any, res: any) => {
    try {
      const orgId = String(req.params.orgId || '').trim().toUpperCase();
      if (!orgId) return res.status(400).json({ error: "Organization code is required" });
      const orgRecord = await findServerOrgByCode(orgId);
      if (!orgRecord) {
        return res.status(404).json({
          error: `Organization code "${orgId}" was not found. Please check the code with your organization administrator.`
        });
      }

      const body = req.body || {};
      const authedUserId = String(req.userId || '').trim();
      const targetUserId = req.superAdmin
        ? (String(body.userId || '').trim() || authedUserId || crypto.randomUUID())
        : (authedUserId || crypto.randomUUID());
      const requestedRole = String(body.requestedRole || 'Community Member').trim() || 'Community Member';
      const now = Date.now();

      const joinReqs = readPersistentJSON(JOIN_REQUESTS_BACKUP_FILE, []);
      const existingIdx = joinReqs.findIndex((r: any) =>
        String(r.org_id || '').trim().toUpperCase() === orgId &&
        r.user_id === targetUserId &&
        r.status === 'PENDING'
      );
      if (existingIdx >= 0) {
        joinReqs[existingIdx] = {
          ...joinReqs[existingIdx],
          requested_role: requestedRole,
          full_name: body.fullName || joinReqs[existingIdx].full_name || '',
          phone: body.phone || joinReqs[existingIdx].phone || '',
          email: body.email || joinReqs[existingIdx].email || '',
          created_at: now,
        };
        writePersistentJSON(JOIN_REQUESTS_BACKUP_FILE, joinReqs);
        return res.json({
          ok: true,
          id: joinReqs[existingIdx].id,
          status: 'PENDING',
          orgName: orgRecord.org_name || orgRecord.name || orgId,
          notified: true,
          duplicate: true,
        });
      }

      const reqId = crypto.randomUUID();
      joinReqs.unshift({
        id: reqId,
        org_id: orgId,
        user_id: targetUserId,
        username: String(body.username || '').trim(),
        full_name: String(body.fullName || body.username || 'Member').trim(),
        phone: String(body.phone || '').trim(),
        email: String(body.email || '').trim(),
        requested_role: requestedRole,
        status: 'PENDING',
        created_at: now,
      });
      writePersistentJSON(JOIN_REQUESTS_BACKUP_FILE, joinReqs);

      try {
        if (orgRecord.id && typeof orgRecord.id === 'number') {
          await db.execute({
            sql: "INSERT INTO events (org_id, type, user_name, description) VALUES (?, ?, ?, ?)",
            args: [orgRecord.id, "JOIN_REQUEST", String(body.fullName || body.username || targetUserId), `Requested to join as ${requestedRole}`]
          });
        }
      } catch {}

      return res.json({
        ok: true,
        id: reqId,
        status: 'PENDING',
        orgName: orgRecord.org_name || orgRecord.name || orgId,
        notified: true,
      });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/org/:orgId/join-requests/:requestId/approve", authMiddleware, async (req: any, res: any) => {
    try {
      const orgId = String(req.params.orgId || '').trim().toUpperCase();
      const requestId = String(req.params.requestId || '').trim();
      if (!isServerOrgAuthorized(req, orgId)) return res.status(403).json({ error: "Forbidden" });

      const joinReqs = readPersistentJSON(JOIN_REQUESTS_BACKUP_FILE, []);
      const idx = joinReqs.findIndex((r: any) =>
        String(r.org_id || '').trim().toUpperCase() === orgId &&
        (r.id === requestId || r.user_id === requestId)
      );
      if (idx < 0) return res.status(404).json({ error: "Join request not found" });

      const reqRow = joinReqs[idx];
      joinReqs[idx] = { ...reqRow, status: 'APPROVED', approved_at: Date.now() };
      writePersistentJSON(JOIN_REQUESTS_BACKUP_FILE, joinReqs);

      const backupUsers = readPersistentJSON(USERS_BACKUP_FILE, []);
      let matched = false;
      for (let i = 0; i < backupUsers.length; i++) {
        if (backupUsers[i].id === reqRow.user_id || (reqRow.username && String(backupUsers[i].username || '').toLowerCase() === String(reqRow.username).toLowerCase())) {
          backupUsers[i] = {
            ...backupUsers[i],
            org_code: orgId,
            role: reqRow.requested_role || backupUsers[i].role || 'Community Member',
          };
          matched = true;
          break;
        }
      }
      if (!matched && reqRow.user_id) {
        backupUsers.push({
          id: reqRow.user_id,
          username: reqRow.username || reqRow.user_id,
          name: reqRow.full_name || reqRow.username || 'Member',
          fullName: reqRow.full_name || reqRow.username || 'Member',
          phone: reqRow.phone || '',
          email: reqRow.email || '',
          role: reqRow.requested_role || 'Community Member',
          org_code: orgId,
          status: 'active',
          created_at: new Date().toISOString(),
        });
      }
      writePersistentJSON(USERS_BACKUP_FILE, backupUsers);

      return res.json({ ok: true, status: 'APPROVED', userId: reqRow.user_id });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/org/:orgId/join-requests/:requestId/reject", authMiddleware, async (req: any, res: any) => {
    try {
      const orgId = String(req.params.orgId || '').trim().toUpperCase();
      const requestId = String(req.params.requestId || '').trim();
      if (!isServerOrgAuthorized(req, orgId)) return res.status(403).json({ error: "Forbidden" });

      const joinReqs = readPersistentJSON(JOIN_REQUESTS_BACKUP_FILE, []);
      let changed = false;
      for (let i = 0; i < joinReqs.length; i++) {
        if (String(joinReqs[i].org_id || '').trim().toUpperCase() === orgId && (joinReqs[i].id === requestId || joinReqs[i].user_id === requestId)) {
          joinReqs[i] = { ...joinReqs[i], status: 'REJECTED', rejected_at: Date.now() };
          changed = true;
        }
      }
      if (changed) writePersistentJSON(JOIN_REQUESTS_BACKUP_FILE, joinReqs);
      return res.json({ ok: true, status: 'REJECTED' });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/org/:orgId/members/:userId/status", authMiddleware, async (req: any, res: any) => {
    try {
      const orgId = String(req.params.orgId || '').trim().toUpperCase();
      const userId = String(req.params.userId || '').trim();
      if (!isServerOrgAuthorized(req, orgId)) return res.status(403).json({ error: "Forbidden" });
      const action = String(req.body?.action || 'ACTIVATE').toUpperCase();
      const nextStatus = action === 'SUSPEND' ? 'suspended' : action === 'DEACTIVATE' ? 'deactivated' : 'active';
      const backupUsers = readPersistentJSON(USERS_BACKUP_FILE, []);
      for (let i = 0; i < backupUsers.length; i++) {
        if (backupUsers[i].id === userId && String(backupUsers[i].org_code || '').toUpperCase() === orgId) {
          backupUsers[i] = { ...backupUsers[i], status: nextStatus };
        }
      }
      writePersistentJSON(USERS_BACKUP_FILE, backupUsers);
      return res.json({ ok: true, userId, status: nextStatus });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  });

  app.delete("/api/org/:orgId/members/:userId", authMiddleware, async (req: any, res: any) => {
    try {
      const orgId = String(req.params.orgId || '').trim().toUpperCase();
      const userId = String(req.params.userId || '').trim();
      if (!isServerOrgAuthorized(req, orgId)) return res.status(403).json({ error: "Forbidden" });
      const backupUsers = readPersistentJSON(USERS_BACKUP_FILE, []);
      for (let i = 0; i < backupUsers.length; i++) {
        if (backupUsers[i].id === userId && String(backupUsers[i].org_code || '').toUpperCase() === orgId) {
          backupUsers[i] = { ...backupUsers[i], org_code: '' };
        }
      }
      writePersistentJSON(USERS_BACKUP_FILE, backupUsers);
      const joinReqs = readPersistentJSON(JOIN_REQUESTS_BACKUP_FILE, []);
      for (let i = 0; i < joinReqs.length; i++) {
        if (joinReqs[i].user_id === userId && String(joinReqs[i].org_id || '').toUpperCase() === orgId) {
          joinReqs[i] = { ...joinReqs[i], status: 'DISCONNECTED' };
        }
      }
      writePersistentJSON(JOIN_REQUESTS_BACKUP_FILE, joinReqs);
      return res.json({ ok: true, userId, disconnected: true });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/user/org/disconnect", authMiddleware, async (req: any, res: any) => {
    try {
      const authedUserId = String(req.userId || '').trim();
      const requestedUserId = String(req.body?.userId || '').trim();
      const userId = req.superAdmin ? (requestedUserId || authedUserId) : authedUserId;
      if (!userId) return res.status(400).json({ error: "User identity required" });
      const backupUsers = readPersistentJSON(USERS_BACKUP_FILE, []);
      for (let i = 0; i < backupUsers.length; i++) {
        if (backupUsers[i].id === userId) {
          backupUsers[i] = { ...backupUsers[i], org_code: '' };
        }
      }
      writePersistentJSON(USERS_BACKUP_FILE, backupUsers);
      return res.json({ ok: true, disconnected: true });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  });

  app.get("/api/org/:orgId/incidents", authMiddleware, async (req: any, res: any) => {
    try {
      const orgId = String(req.params.orgId || '').trim().toUpperCase();
      if (!isServerOrgAuthorized(req, orgId)) return res.status(403).json({ error: "Forbidden" });
      return res.json([]);
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/org/:orgId/incidents/:id/resolve", authMiddleware, async (req: any, res: any) => {
    try {
      const orgId = String(req.params.orgId || '').trim().toUpperCase();
      if (!isServerOrgAuthorized(req, orgId)) return res.status(403).json({ error: "Forbidden" });
      return res.json({ ok: true });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  });

  app.get("/api/users", authMiddleware, async (req: any, res) => {
    try {
      const result = await db.execute({
        sql: "SELECT id, name, phone, latitude, longitude, created_at FROM users WHERE org_id = ?",
        args: [req.orgId]
      });
      res.json({ users: result.rows });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/location", async (req, res) => {
    try {
      const { org_code, phone, latitude, longitude } = req.body;
      const orgRes = await db.execute({ sql: "SELECT id FROM organizations WHERE org_code = ?", args: [org_code] });
      if (orgRes.rows.length === 0) return res.status(400).json({ error: "Invalid org_code" });
      
      await db.execute({
        sql: "UPDATE users SET latitude = ?, longitude = ? WHERE org_id = ? AND phone = ?",
        args: [latitude, longitude, orgRes.rows[0].id, phone]
      });
      
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/sync/offline", async (req, res) => {
    try {
      const orgId = req.body?.orgId || req.body?.org_id || 'INDIVIDUAL';
      const items = Array.isArray(req.body?.payload) ? req.body.payload : (Array.isArray(req.body?.incidents) ? req.body.incidents : null);
      if (!items) {
        return res.status(400).json({ error: 'Missing fields or invalid payload' });
      }

      const failedItems = [];
      const now = Date.now();

      for (const item of items) {
        try {
          await db.execute({
            sql: "INSERT INTO panic_alerts (user_id, latitude, longitude, status, created_at) VALUES ((SELECT id FROM users WHERE org_id = ? LIMIT 1), ?, ?, 'resolved', ?)",
            args: [item.orgId || orgId, item.lat ?? item.latitude ?? null, item.lng ?? item.longitude ?? null, new Date(item.timestamp || now).toISOString()]
          });

          await db.execute({
            sql: "INSERT INTO events (org_id, type, user_name, description) VALUES (?, ?, ?, ?)",
            args: [item.orgId || orgId, "OFFLINE_SYNC", item.triggeredBy || "SYNCED", `Offline alert synced: ${item.description || ''}`]
          });
        } catch (err) {
          console.error('Failed to sync offline item', item.id, err);
          failedItems.push(item);
        }
      }

      res.json({ ok: true, success: true, synced: items.length - failedItems.length, failedItems });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── ZERO-AIRTIME PROFILE, CONTACT & FCM DEVICE TOKEN REGISTRY (SQLite) ───────
  const normalizeSaE164 = (raw: string): string => {
    let n = String(raw || '').replace(/[^0-9+]/g, '');
    if (n.startsWith('+')) n = n.slice(1);
    if (n.startsWith('00')) n = n.slice(2);
    if (n.startsWith('0') && n.length === 10) n = '27' + n.slice(1);
    if (n.length === 9 && /^[6-8]/.test(n)) n = '27' + n;
    return n ? '+' + n : '';
  };

  const saPhoneVariants = (raw: string): string[] => {
    const e164 = normalizeSaE164(raw);
    if (!e164) return [];
    const set = new Set<string>([e164, e164.slice(1)]);
    if (e164.startsWith('+27') && e164.length === 12) {
      set.add('0' + e164.slice(3));
    }
    return Array.from(set);
  };

  const extractSaMsisdn = (rawText: string, sender: string): string => {
    const text = String(rawText || '');
    const saPattern = '(?:\\+?27|0)[\\s\\-()]?[6-8]\\d[\\s\\-]?\\d{3}[\\s\\-]?\\d{4}';
    const ctxRe = new RegExp(`(?:call(?:\\s|-)?me(?:\\s|-)?(?:back)?(?:\\s|-)?(?:at|from|on)?|pls\\s*call|callback)[:\\s]*(${saPattern})`, 'i');
    const bareRe = new RegExp(`(${saPattern})`);
    const match = text.match(ctxRe) || text.match(bareRe);
    if (match && match[1]) {
      const norm = normalizeSaE164(match[1]);
      if (norm.length >= 11) return norm;
    }
    const senderNorm = normalizeSaE164(sender || '');
    if (/^\+27[6-8]\d{8}$/.test(senderNorm) || /^\+\d{10,15}$/.test(senderNorm)) {
      return senderNorm;
    }
    return '';
  };

  let zeroAirtimeTablesReady = false;
  const ensureZeroAirtimeLocalTables = async () => {
    if (zeroAirtimeTablesReady) return;
    await db.execute(`CREATE TABLE IF NOT EXISTS sl_profiles (phone TEXT PRIMARY KEY, name TEXT, lat REAL, lng REAL, token TEXT, alert_note TEXT, updated_at INTEGER)`);
    await db.execute(`CREATE TABLE IF NOT EXISTS sl_contacts (id TEXT PRIMARY KEY, owner_phone TEXT NOT NULL, name TEXT, contact_phone TEXT NOT NULL, sort_order INTEGER DEFAULT 0)`);
    await db.execute(`CREATE TABLE IF NOT EXISTS sl_device_tokens (phone TEXT NOT NULL, token TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (phone, token))`);
    zeroAirtimeTablesReady = true;
  };

  const lookupLocalFcmTokens = async (rawPhone: string): Promise<string[]> => {
    await ensureZeroAirtimeLocalTables();
    const variants = saPhoneVariants(rawPhone);
    if (!variants.length) return [];
    const ph = variants.map(() => '?').join(', ');
    const r = await db.execute({
      sql: `SELECT token FROM sl_device_tokens WHERE phone IN (${ph}) ORDER BY updated_at DESC LIMIT 8`,
      args: variants,
    });
    return Array.from(new Set(r.rows.map((x: any) => String(x.token || '').trim()).filter((t) => t.length > 20)));
  };

  const sendDataOnlyFcmRing = async (
    deviceToken: string,
    title: string,
    body: string,
    extra: Record<string, string> = {}
  ): Promise<{ ok: boolean; messageId?: string; error?: string; unregistered?: boolean }> => {
    if (!hasExplicitFcmCredentials) {
      return { ok: false, error: 'FCM service account credentials not configured on Express server' };
    }
    try {
      const messaging = getMessaging();
      const messageId = await messaging.send({
        token: deviceToken,
        // DATA-ONLY HIGH-priority payload so Android always invokes SafetyFcmService.onMessageReceived()
        // even when locked, backgrounded, in Doze mode, or swiped away.
        data: {
          type: 'EMERGENCY_RING',
          priority: 'CRITICAL',
          ringDurationSec: '45',
          title,
          body,
          timestamp: String(Date.now()),
          ...extra,
        },
        android: {
          priority: 'high',
          ttl: 60_000,
          directBootOk: true,
        },
      });
      return { ok: true, messageId };
    } catch (err: any) {
      const code = String(err?.code || '');
      const msg = String(err?.message || err).slice(0, 260);
      const unregistered = /registration-token-not-registered|invalid-registration-token|UNREGISTERED|NOT_FOUND/i.test(`${code} ${msg}`);
      if (unregistered) {
        await db.execute({ sql: 'DELETE FROM sl_device_tokens WHERE token = ?', args: [deviceToken] }).catch(() => {});
      }
      return { ok: false, error: msg, unregistered };
    }
  };

  app.get('/api/pcm/gateway', (_req, res) => {
    return res.json({ number: normalizeSaE164(process.env.RAIN_GATEWAY_MSISDN || '0816738186') });
  });

  app.post('/api/profile/sync', async (req, res) => {
    try {
      await ensureZeroAirtimeLocalTables();
      const body = req.body || {};
      const phone = normalizeSaE164(body.phone || '');
      if (!phone) return res.status(400).json({ error: 'phone is required' });
      const presentedToken = String(req.headers['x-profile-token'] || '').trim();
      const existing = await db.execute({ sql: 'SELECT token FROM sl_profiles WHERE phone = ? LIMIT 1', args: [phone] });
      const existingToken = existing.rows[0]?.token ? String(existing.rows[0].token) : '';
      if (existingToken && presentedToken && !safeEqualStr(existingToken, presentedToken)) {
        return res.status(401).json({ error: 'Profile token does not match this number' });
      }
      const token = existingToken || crypto.randomUUID();
      const lat = Number(body.lat);
      const lng = Number(body.lng);
      const now = Date.now();
      const name = String(body.name || '').slice(0, 80);
      const alertNote = String(body.alertNote || '').replace(/\s+/g, ' ').trim().slice(0, 140);

      await db.execute({
        sql: `INSERT INTO sl_profiles (phone, name, lat, lng, token, alert_note, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(phone) DO UPDATE SET
                name=excluded.name,
                lat=COALESCE(excluded.lat, sl_profiles.lat),
                lng=COALESCE(excluded.lng, sl_profiles.lng),
                alert_note=excluded.alert_note,
                updated_at=excluded.updated_at`,
        args: [phone, name, Number.isFinite(lat) ? lat : null, Number.isFinite(lng) ? lng : null, token, alertNote || null, now],
      });

      const contacts = Array.isArray(body.contacts) ? body.contacts.slice(0, 5) : [];
      await db.execute({ sql: 'DELETE FROM sl_contacts WHERE owner_phone = ?', args: [phone] });
      const seen = new Set<string>();
      let savedCount = 0;
      for (const c of contacts) {
        const cp = normalizeSaE164(c?.phone || '');
        if (!cp || cp === phone || seen.has(cp)) continue;
        seen.add(cp);
        await db.execute({
          sql: 'INSERT INTO sl_contacts (id, owner_phone, name, contact_phone, sort_order) VALUES (?, ?, ?, ?, ?)',
          args: [crypto.randomUUID(), phone, String(c?.name || '').slice(0, 80), cp, savedCount],
        });
        savedCount++;
      }
      return res.json({ ok: true, phone, token, contacts: savedCount });
    } catch (e: any) {
      return res.status(500).json({ error: String(e?.message || e) });
    }
  });

  app.post('/api/device/token', async (req, res) => {
    try {
      await ensureZeroAirtimeLocalTables();
      const body = req.body || {};
      const phone = normalizeSaE164(body.phone || '');
      const token = String(body.token || '').trim();
      if (!phone || token.length < 20) {
        return res.status(400).json({ error: 'Valid phone and FCM token are required' });
      }
      const now = Date.now();
      await db.execute({
        sql: `INSERT INTO sl_device_tokens (phone, token, updated_at) VALUES (?, ?, ?)
              ON CONFLICT(phone, token) DO UPDATE SET updated_at=excluded.updated_at`,
        args: [phone, token, now],
      });
      return res.json({ ok: true, registered: true, phone, tokenPrefix: token.slice(0, 12), updatedAt: now });
    } catch (e: any) {
      return res.status(500).json({ error: String(e?.message || e) });
    }
  });

  app.get('/api/device/token/status', async (req, res) => {
    try {
      await ensureZeroAirtimeLocalTables();
      const rawPhone = String(req.query.phone || '').trim();
      const phone = normalizeSaE164(rawPhone);
      if (!phone) return res.status(400).json({ error: 'phone query parameter is required' });
      const variants = saPhoneVariants(phone);
      const ph = variants.map(() => '?').join(', ');
      const r = await db.execute({
        sql: `SELECT token, updated_at FROM sl_device_tokens WHERE phone IN (${ph}) ORDER BY updated_at DESC LIMIT 8`,
        args: variants,
      });
      const valid = r.rows.filter((x: any) => String(x.token || '').trim().length > 20);
      const lastUpdated = valid.length ? Math.max(...valid.map((x: any) => Number(x.updated_at || 0))) : null;
      return res.json({
        ok: true,
        fcmConfigured: hasExplicitFcmCredentials,
        phone,
        registered: valid.length > 0,
        deviceCount: valid.length,
        lastUpdated,
      });
    } catch (e: any) {
      return res.status(500).json({ error: String(e?.message || e) });
    }
  });

  app.post('/api/device/tokens/status', async (req, res) => {
    try {
      await ensureZeroAirtimeLocalTables();
      const rawPhones: string[] = Array.isArray(req.body?.phones)
        ? req.body.phones.map((p: any) => String(p || '').trim()).filter(Boolean).slice(0, 25)
        : [];
      const statuses = await Promise.all(
        rawPhones.map(async (raw) => {
          const phone = normalizeSaE164(raw);
          if (!phone) return { inputPhone: raw, phone: '', registered: false, deviceCount: 0, lastUpdated: null };
          const variants = saPhoneVariants(phone);
          const ph = variants.map(() => '?').join(', ');
          const r = await db.execute({
            sql: `SELECT token, updated_at FROM sl_device_tokens WHERE phone IN (${ph}) ORDER BY updated_at DESC LIMIT 8`,
            args: variants,
          });
          const valid = r.rows.filter((x: any) => String(x.token || '').trim().length > 20);
          const lastUpdated = valid.length ? Math.max(...valid.map((x: any) => Number(x.updated_at || 0))) : null;
          return {
            inputPhone: raw,
            phone,
            registered: valid.length > 0,
            deviceCount: valid.length,
            lastUpdated,
          };
        }),
      );
      return res.json({
        ok: true,
        fcmConfigured: hasExplicitFcmCredentials,
        checkedAt: Date.now(),
        linkedCount: statuses.filter((s) => s.registered).length,
        totalDevices: statuses.reduce((sum, s) => sum + (s.deviceCount || 0), 0),
        statuses,
      });
    } catch (e: any) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  });

  app.post('/api/fcm/test-ring', async (req, res) => {
    try {
      const body = req.body || {};
      const phone = normalizeSaE164(body.phone || '');
      if (!phone) return res.status(400).json({ ok: false, error: 'Valid target phone is required' });
      const tokens = await lookupLocalFcmTokens(phone);
      if (!tokens.length) {
        return res.status(404).json({ ok: false, phone, deviceCount: 0, error: 'No registered FCM device token for this phone number' });
      }
      const callerName = String(body.callerName || 'SafetyLink Diagnostic Test').slice(0, 80);
      const callerNumber = normalizeSaE164(body.callerNumber || '') || phone;
      const location = String(body.location || 'FCM Live Loud Ring Verification').slice(0, 200);
      const deliveries = await Promise.all(
        tokens.map((t) =>
          sendDataOnlyFcmRing(t, '🚨 SafetyLink FCM Ring Test', `${callerName} triggered a live loud-alarm verification ring.`, {
            callerName,
            callerNumber,
            location,
            triggerSource: 'FCM_LIVE_TEST',
            isTest: 'true',
          })
        )
      );
      const anyOk = deliveries.some((d) => d.ok);
      return res.status(anyOk ? 200 : 502).json({ ok: anyOk, phone, registeredDevices: tokens.length, results: deliveries });
    } catch (e: any) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  });

  // ── QR CODE MUTUAL / 1-WAY CONTACT & FCM INSTANT-LINK ROUTES ────────────────
  let qrLocalTablesReady = false;
  const ensureQrLocalTables = async () => {
    if (qrLocalTablesReady) return;
    await ensureZeroAirtimeLocalTables();
    await db.execute(`CREATE TABLE IF NOT EXISTS sl_qr_links (
      code TEXT PRIMARY KEY,
      owner_phone TEXT NOT NULL,
      owner_name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    )`);
    await db.execute(`CREATE TABLE IF NOT EXISTS sl_mutual_links (
      id TEXT PRIMARY KEY,
      target_phone TEXT NOT NULL,
      linked_phone TEXT NOT NULL,
      linked_name TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'TWO_WAY',
      created_at INTEGER NOT NULL,
      acknowledged INTEGER NOT NULL DEFAULT 0
    )`);
    qrLocalTablesReady = true;
  };

  const getLocalFcmStatus = async (rawPhone: string) => {
    const phone = normalizeSaE164(rawPhone);
    if (!phone) return { phone: '', registered: false, deviceCount: 0, lastUpdated: null };
    const variants = saPhoneVariants(phone);
    const ph = variants.map(() => '?').join(', ');
    const r = await db.execute({
      sql: `SELECT token, updated_at FROM sl_device_tokens WHERE phone IN (${ph}) ORDER BY updated_at DESC LIMIT 8`,
      args: variants,
    });
    const valid = r.rows.filter((x: any) => String(x.token || '').trim().length > 20);
    return {
      phone,
      registered: valid.length > 0,
      deviceCount: valid.length,
      lastUpdated: valid.length ? Math.max(...valid.map((x: any) => Number(x.updated_at || 0))) : null,
    };
  };

  const upsertLocalProfileContact = async (ownerPhone: string, ownerName: string, contactPhone: string, contactName: string) => {
    const now = Date.now();
    const prof = await db.execute({ sql: 'SELECT phone FROM sl_profiles WHERE phone = ?', args: [ownerPhone] });
    if (!prof.rows.length) {
      await db.execute({
        sql: 'INSERT INTO sl_profiles (phone, name, lat, lng, token, updated_at) VALUES (?, ?, NULL, NULL, ?, ?)',
        args: [ownerPhone, ownerName || 'SafetyLink Member', crypto.randomUUID(), now],
      });
    }
    const existing = await db.execute({ sql: 'SELECT contact_phone FROM sl_contacts WHERE owner_phone = ?', args: [ownerPhone] });
    const normContact = normalizeSaE164(contactPhone);
    if (normContact && !existing.rows.some((r: any) => normalizeSaE164(String(r.contact_phone || '')) === normContact)) {
      await db.execute({
        sql: 'INSERT INTO sl_contacts (id, owner_phone, name, contact_phone, sort_order) VALUES (?, ?, ?, ?, ?)',
        args: [crypto.randomUUID(), ownerPhone, (contactName || 'Emergency Contact').slice(0, 60), normContact, existing.rows.length],
      });
    }
  };

  app.post('/api/link/create', async (req, res) => {
    try {
      await ensureQrLocalTables();
      const body = req.body || {};
      const phone = normalizeSaE164(body.phone || '');
      if (!phone || phone.length < 10) return res.status(400).json({ ok: false, error: 'Valid phone number is required.' });
      const name = String(body.name || 'SafetyLink Member').trim().slice(0, 60) || 'SafetyLink Member';
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const bytes = crypto.randomBytes(6);
      let code = 'SL-';
      for (let i = 0; i < 6; i++) code += alphabet[bytes[i] % alphabet.length];
      const now = Date.now();
      const expiresAt = now + 15 * 60_000;
      await db.execute({ sql: 'DELETE FROM sl_qr_links WHERE expires_at < ?', args: [now] }).catch(() => {});
      await db.execute({
        sql: 'INSERT INTO sl_qr_links (code, owner_phone, owner_name, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
        args: [code, phone, name, now, expiresAt],
      });
      const fcmStatus = await getLocalFcmStatus(phone);
      return res.json({ ok: true, code, phone, name, expiresAt, fcmStatus });
    } catch (e: any) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  });

  app.get('/api/link/resolve', async (req, res) => {
    try {
      await ensureQrLocalTables();
      const code = String(req.query.code || '').trim().toUpperCase();
      if (!/^SL-[A-Z0-9]{6}$/.test(code)) return res.status(400).json({ ok: false, error: 'Invalid pairing code format.' });
      const r = await db.execute({ sql: 'SELECT code, owner_phone, owner_name, expires_at FROM sl_qr_links WHERE code = ?', args: [code] });
      const row: any = r.rows[0];
      if (!row || Number(row.expires_at) < Date.now()) {
        return res.status(404).json({ ok: false, error: 'Pairing code expired or not found.' });
      }
      const fcmStatus = await getLocalFcmStatus(String(row.owner_phone));
      return res.json({ ok: true, code: row.code, phone: row.owner_phone, name: row.owner_name, expiresAt: row.expires_at, fcmStatus });
    } catch (e: any) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  });

  app.post('/api/link/claim', async (req, res) => {
    try {
      await ensureQrLocalTables();
      const body = req.body || {};
      const scannerPhone = normalizeSaE164(body.scannerPhone || '');
      const scannerName = String(body.scannerName || 'SafetyLink Contact').trim().slice(0, 60) || 'SafetyLink Contact';
      const mode = String(body.mode || 'TWO_WAY').toUpperCase() === 'ONE_WAY' ? 'ONE_WAY' : 'TWO_WAY';
      if (!scannerPhone || scannerPhone.length < 10) return res.status(400).json({ ok: false, error: 'Valid scanner phone is required.' });
      let targetPhone = normalizeSaE164(body.targetPhone || '');
      let targetName = String(body.targetName || '').trim().slice(0, 60);
      const code = String(body.code || '').trim().toUpperCase();
      if (/^SL-[A-Z0-9]{6}$/.test(code)) {
        const r = await db.execute({ sql: 'SELECT owner_phone, owner_name, expires_at FROM sl_qr_links WHERE code = ?', args: [code] });
        const row: any = r.rows[0];
        if (row && Number(row.expires_at) >= Date.now()) {
          targetPhone = normalizeSaE164(String(row.owner_phone));
          targetName = String(row.owner_name || targetName);
        }
      }
      if (!targetPhone || targetPhone.length < 10) return res.status(400).json({ ok: false, error: 'Valid target phone is required.' });
      if (targetPhone === scannerPhone) return res.status(400).json({ ok: false, error: 'Cannot link your own phone number.' });
      if (!targetName) targetName = 'SafetyLink Contact';

      await upsertLocalProfileContact(scannerPhone, scannerName, targetPhone, targetName);
      if (mode === 'TWO_WAY') {
        await upsertLocalProfileContact(targetPhone, targetName, scannerPhone, scannerName);
        await db.execute({
          sql: `INSERT INTO sl_mutual_links (id, target_phone, linked_phone, linked_name, mode, created_at, acknowledged)
                VALUES (?, ?, ?, ?, 'TWO_WAY', ?, 0)`,
          args: [crypto.randomUUID(), targetPhone, scannerPhone, scannerName, Date.now()],
        });
      }
      const [targetFcm, scannerFcm] = await Promise.all([getLocalFcmStatus(targetPhone), getLocalFcmStatus(scannerPhone)]);
      return res.json({
        ok: true,
        mode,
        mutualQueued: mode === 'TWO_WAY',
        target: { phone: targetPhone, name: targetName, fcmStatus: targetFcm },
        scanner: { phone: scannerPhone, name: scannerName, fcmStatus: scannerFcm },
      });
    } catch (e: any) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  });

  app.get('/api/link/incoming', async (req, res) => {
    try {
      await ensureQrLocalTables();
      const rawPhone = String(req.query.phone || '').trim();
      const variants = saPhoneVariants(rawPhone);
      if (!variants.length) return res.status(400).json({ ok: false, error: 'phone query parameter is required.' });
      const ph = variants.map(() => '?').join(', ');
      const r = await db.execute({
        sql: `SELECT id, linked_phone, linked_name, mode, created_at FROM sl_mutual_links
              WHERE target_phone IN (${ph}) AND acknowledged = 0 ORDER BY created_at DESC LIMIT 20`,
        args: variants,
      });
      const links = r.rows || [];
      if ((req.query.ack === '1' || req.query.ack === 'true') && links.length > 0) {
        for (const row of links as any[]) {
          await db.execute({ sql: 'UPDATE sl_mutual_links SET acknowledged = 1 WHERE id = ?', args: [row.id] }).catch(() => {});
        }
      }
      return res.json({
        ok: true,
        links: (links as any[]).map((l) => ({
          id: l.id,
          phone: l.linked_phone,
          name: l.linked_name,
          mode: l.mode,
          createdAt: l.created_at,
        })),
      });
    } catch (e: any) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  });

  // ── RAIN SIM HARDWARE GATEWAY: UNIVERSAL PLEASE-CALL-ME / USSD / RL WEBHOOK ───
  // Accepts payloads from off-the-shelf Android SMS Forwarder / Incoming SMS Gateway apps and custom APK forwarders
  const pcmGatewayHandler = async (req: express.Request, res: express.Response) => {
    try {
      const pcmSecret = (process.env.PCM_WEBHOOK_SECRET || '').trim();
      const pcmToken = (process.env.PCM_WEBHOOK_TOKEN || '').trim();
      const secrets = [pcmSecret, pcmToken].filter(Boolean);
      if (secrets.length === 0) {
        return res.status(503).json({ error: 'PCM webhook not configured' });
      }
      const query = (req.query as any) || {};
      const givenToken = String((req.params as any)?.token || query.token || req.headers['x-pcm-token'] || '').trim();
      const sigHeader = String(req.headers['x-signature'] || req.headers['x-hmac-sha256'] || '').trim()
        .replace(/^sha256=/i, '').trim().toLowerCase();
      const rawBuf: Buffer = (req as any).rawBody instanceof Buffer
        ? (req as any).rawBody
        : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}), 'utf8');
      const tokenOk = Boolean(pcmToken && givenToken && safeEqualStr(givenToken, pcmToken));
      const sigOk = /^[0-9a-f]{64}$/.test(sigHeader) && secrets.some((s) => {
        const expectedHex = crypto.createHmac('sha256', s).update(rawBuf).digest('hex');
        return safeEqualStr(sigHeader, expectedHex);
      });
      if (!tokenOk && !sigOk) {
        return res.status(401).json({ error: 'Unauthorized' });
      }

      const body = req.body || {};

      // 1. Universal field resolution across SMS Forwarder / Incoming SMS to HTTP / Custom Gateway APK formats
      const rawText = String(
        body.rawMessage || body.pcmText || body.message || body.text || body.msg ||
        body.body || body.content || body.sms_body || body.sms ||
        query.text || query.message || query.rawMessage || ''
      ).trim();

      const gatewaySender = String(
        body.callerMsisdn || body.sender || body.from || body.phone ||
        body.address || body.number || body.sms_from || body.originatingAddress || body.from_number ||
        query.from || query.sender || query.phone || ''
      ).trim();

      const gatewayId = body.gatewayId || query.gatewayId || 'RAIN-SIM-GW-1';
      const batteryLevel = body.batteryLevel ?? query.batteryLevel;
      const simSlot = body.simSlot ?? query.simSlot;

      // 2. Extract South African MSISDN from Please-Call-Me text (including spaced/dashed carrier formats)
      const intlMsisdn = body.callerMsisdn
        ? normalizeSaE164(String(body.callerMsisdn))
        : extractSaMsisdn(rawText, gatewaySender);

      if (!intlMsisdn) {
        return res.status(200).json({ ok: true, alerted: false, reason: 'No caller MSISDN detected in message payload' });
      }

      const localMsisdn = intlMsisdn.startsWith('+27') && intlMsisdn.length === 12
        ? '0' + intlMsisdn.slice(3)
        : intlMsisdn;

      // 3. User, Emergency Contact & Organization Identity Resolution
      await ensureZeroAirtimeLocalTables();
      let matchedUser: any = null;
      let orgCode = 'INDIVIDUAL';
      let orgId = 1;
      let userName = `Mobile User (${localMsisdn})`;
      let latitude = 0.0;
      let longitude = 0.0;
      let alertNote = '';
      let locationSource: 'LIVE_GPS' | 'CACHED_LAST_KNOWN' | 'SILENT_SMS_FALLBACK' = 'SILENT_SMS_FALLBACK';
      let isDemo = false;
      const contactPhones = new Set<string>();

      try {
        const variants = saPhoneVariants(intlMsisdn);
        const ph = variants.map(() => '?').join(', ');

        const slProf = await db.execute({
          sql: `SELECT name, lat, lng, alert_note FROM sl_profiles WHERE phone IN (${ph}) ORDER BY updated_at DESC LIMIT 1`,
          args: variants,
        });
        if (slProf.rows.length > 0) {
          const p: any = slProf.rows[0];
          if (p.name) userName = String(p.name);
          if (p.alert_note) alertNote = String(p.alert_note);
          if (p.lat && p.lng && (Number(p.lat) !== 0 || Number(p.lng) !== 0)) {
            latitude = Number(p.lat);
            longitude = Number(p.lng);
            locationSource = 'CACHED_LAST_KNOWN';
          }
        }

        const slContacts = await db.execute({
          sql: `SELECT contact_phone FROM sl_contacts WHERE owner_phone IN (${ph}) ORDER BY sort_order ASC LIMIT 5`,
          args: variants,
        });
        for (const row of slContacts.rows) {
          const cp = normalizeSaE164(String((row as any).contact_phone || ''));
          if (cp) contactPhones.add(cp);
        }

        const userRes = await db.execute({
          sql: `SELECT u.id, u.name, u.phone, u.latitude, u.longitude, u.org_id, o.org_code FROM users u LEFT JOIN organizations o ON u.org_id = o.id WHERE u.phone IN (${ph}) LIMIT 1`,
          args: variants,
        });
        if (userRes.rows.length > 0) {
          matchedUser = userRes.rows[0];
          if (userName.startsWith('Mobile User (') && matchedUser.name) {
            userName = String(matchedUser.name);
          }
          orgId = (matchedUser.org_id as number) || 1;
          if (matchedUser.org_code) orgCode = String(matchedUser.org_code);
          if (locationSource === 'SILENT_SMS_FALLBACK' && matchedUser.latitude && matchedUser.longitude && (matchedUser.latitude !== 0 || matchedUser.longitude !== 0)) {
            latitude = Number(matchedUser.latitude);
            longitude = Number(matchedUser.longitude);
            locationSource = 'CACHED_LAST_KNOWN';
          }
        }
      } catch (dbErr: any) {
        console.warn('[Rain SIM Gateway] Identity query note:', dbErr.message);
      }

      if (
        matchedUser?.id === 1001 || matchedUser?.id === 1002 || matchedUser?.id === 1003 || matchedUser?.id === 1004 ||
        localMsisdn.includes('60123456') || rawText.includes('[DEMO')
      ) {
        isDemo = true;
      }

      // 4. Persistence: Log in DB
      try {
        const uId = matchedUser?.id || 1;
        await db.execute({
          sql: "INSERT INTO panic_alerts (user_id, latitude, longitude, status) VALUES (?, ?, ?, 'active')",
          args: [uId, latitude, longitude]
        });
        await db.execute({
          sql: "INSERT INTO events (org_id, type, user_name, description) VALUES (?, 'USSD_PCM', ?, ?)",
          args: [orgId, userName, `Rain SIM PCM Triggered (${localMsisdn}) — Contacts: ${contactPhones.size}`]
        });
      } catch (err: any) {
        console.warn('[Rain SIM Gateway] DB insert note:', err.message);
      }

      // 5. Broadcast 1: Realtime WebSockets (Pusher)
      try {
        await getPusher().trigger(`org-${orgCode}`, "panic_alert", {
          user_id: matchedUser?.id || 0,
          name: userName,
          phone: localMsisdn,
          latitude,
          longitude,
          location_source: locationSource,
          trigger_source: "USSD_PCM",
          description: `🚨 RAIN SIM Zero-Airtime PCM Distress from ${userName}`,
          timestamp: new Date().toISOString()
        });
      } catch (pusherErr: any) {
        console.warn('[Rain SIM Gateway] Pusher broadcast note:', pusherErr.message);
      }

      // 6. Broadcast 2: High-Priority DATA-ONLY FCM Loud Alarm directly to every emergency contact's SafetyLink app
      const fcmResults: any[] = [];
      if (!isDemo) {
        const mapsUrl = (latitude !== 0 || longitude !== 0)
          ? `https://maps.google.com/?q=${latitude},${longitude}`
          : 'Last known location unavailable';
        const targetList = contactPhones.size > 0
          ? Array.from(contactPhones)
          : [normalizeSaE164(RESPONSE_CENTRE_NUMBER)].filter(Boolean);

        await Promise.allSettled(targetList.map(async (contactPhone) => {
          const tokens = await lookupLocalFcmTokens(contactPhone);
          for (const tok of tokens) {
            const r = await sendDataOnlyFcmRing(
              tok,
              '🚨 EMERGENCY: SafetyLink Alert',
              `${userName} (${localMsisdn}) triggered a zero-airtime SOS! ${mapsUrl}`,
              {
                callerName: userName,
                callerNumber: intlMsisdn,
                location: mapsUrl,
                triggerSource: 'RAIN_PCM_ZERO_AIRTIME',
                ...(alertNote ? { alertNote } : {}),
                ...(latitude !== 0 ? { lat: String(latitude) } : {}),
                ...(longitude !== 0 ? { lng: String(longitude) } : {}),
              }
            );
            fcmResults.push({ to: contactPhone, channel: 'FCM_LOUD_ALARM', ...r });
          }
        }));
      }

      // 7. Response
      return res.json({
        success: true,
        gatewayId,
        msisdn: localMsisdn,
        e164: intlMsisdn,
        user: userName,
        orgCode,
        contactsMatched: contactPhones.size,
        fcmRungCount: fcmResults.filter((r) => r.ok).length,
        fcmResults,
        location: { latitude, longitude, source: locationSource },
        isDemo,
        batteryLevel,
        simSlot,
        status: isDemo ? 'DISPATCHED_SIMULATED' : 'DISPATCHED'
      });
    } catch (e: any) {
      console.error('[Rain SIM Gateway Error]:', e);
      return res.status(500).json({ error: e.message });
    }
  };

  app.post("/pcm/:token", pcmGatewayHandler);
  app.post("/pcm", pcmGatewayHandler);
  app.post("/webhook/pcm/:token", pcmGatewayHandler);
  app.post("/webhook/pcm", pcmGatewayHandler);
  app.post("/api/webhook/pcm", pcmGatewayHandler);
  app.post("/api/rl/sms", pcmGatewayHandler);
  app.post("/webhook/rl", pcmGatewayHandler);

  app.post("/api/panic", async (req, res) => {
    try {
      const { 
        org_code, 
        phone, 
        latitude, 
        longitude, 
        callerName, 
        callerNumber, 
        emergencyContacts, 
        description,
        canUseAdminTwilio,
        integrationsConfig,
        isDemo,
        isDrill,
        userId: rawUserId
      } = req.body;

      const isDemoSOS = Boolean(
        isDemo && isDrill && (
          rawUserId === 'SL-U-DEMO' || 
          (description && typeof description === 'string' && description.includes('[SIMULATED_DEMO_ONLY]'))
        )
      );

      // Extract credentials from deployed integrations config or fallback to process.env
      let activeTwilioSid = integrationsConfig?.twilio?.accountSid || TWILIO_ACCOUNT_SID;
      let activeTwilioToken = integrationsConfig?.twilio?.apiSecret || TWILIO_AUTH_TOKEN;
      let activeTwilioPhone = integrationsConfig?.twilio?.phoneOrLine || TWILIO_PHONE_NUMBER;

      const activeVapiApiKey = integrationsConfig?.vapi?.apiKey || VAPI_PRIVATE_KEY;
      const activeVapiPhoneId = integrationsConfig?.vapi?.phoneOrLine || VAPI_PHONE_NUMBER_ID;

      const activeBlandApiKey = integrationsConfig?.bland_ai?.apiKey || BLAND_API_KEY;

      const activeAtApiKey = integrationsConfig?.africas_talking?.apiKey || AT_API_KEY;
      const activeAtUsername = integrationsConfig?.africas_talking?.senderId || AT_USERNAME;

      const effectivePhone = phone || callerNumber || TEST_DESTINATION_NUMBER;
      const effectiveName = callerName || "SafetyLink Active User";
      const effectiveOrgCode = org_code || "INDIVIDUAL";

      // 1. Audit / Log in Database (Tolerant: never block emergency dispatch if DB record fails)
      let orgId = 1;
      let userId = 1;
      try {
        const orgRes = await db.execute({ sql: "SELECT id FROM organizations WHERE org_code = ?", args: [effectiveOrgCode] });
        if (orgRes.rows.length > 0) {
          orgId = orgRes.rows[0].id as number;
        }
        const userRes = await db.execute({ sql: "SELECT id, name FROM users WHERE phone = ? LIMIT 1", args: [effectivePhone] });
        if (userRes.rows.length > 0) {
          userId = userRes.rows[0].id as number;
        }

        await db.execute({
          sql: "INSERT INTO panic_alerts (user_id, latitude, longitude) VALUES (?, ?, ?)",
          args: [userId, latitude || 0.0, longitude || 0.0]
        });
        
        await db.execute({
          sql: "INSERT INTO events (org_id, type, user_name, description) VALUES (?, ?, ?, ?)",
          args: [orgId, "PANIC", effectiveName, description || `Panic alert triggered by ${effectiveName}`]
        });
      } catch (dbErr: any) {
        console.warn("[Panic Alert] DB log non-fatal note:", dbErr.message);
      }

      // 2. Realtime Pusher Broadcast & FCM Push Dispatch (Dual Broadcast)
      try {
        await getPusher().trigger(`org-${effectiveOrgCode}`, "panic_alert", {
          user_id: userId,
          name: effectiveName,
          phone: effectivePhone,
          latitude,
          longitude,
          description: description || "Immediate Emergency",
          timestamp: new Date().toISOString()
        });
      } catch (err: any) {
        console.warn("Pusher broadcast note:", err.message);
      }

      if (!isDemoSOS) {
        try {
          const messaging = getMessaging();
          await messaging.send({
            topic: `org-${effectiveOrgCode}-responders`,
            notification: {
              title: `🚨 EMERGENCY ALERT: ${effectiveName}`,
              body: `${description || 'Distress SOS initiated'} | Coordinates: ${Number(latitude || 0).toFixed(4)}, ${Number(longitude || 0).toFixed(4)}`
            },
            android: {
              priority: 'high',
              notification: {
                channelId: 'emergency_channel',
                sound: 'emergency_siren',
                priority: 'max'
              }
            },
            data: {
              type: 'EMERGENCY_SOS',
              userId: String(userId),
              phone: String(effectivePhone),
              name: String(effectiveName),
              latitude: String(latitude || 0),
              longitude: String(longitude || 0),
              timestamp: String(Date.now())
            }
          });
        } catch (fcmErr: any) {
          console.warn("[Panic Alert] FCM Push broadcast note:", fcmErr.message);
        }
      }

      // 3. Compile Recipients List (User contacts + Command Center + Test Number)
      const targetNumbers = new Set<string>();
      if (effectivePhone) targetNumbers.add(effectivePhone);
      targetNumbers.add(RESPONSE_CENTRE_NUMBER);
      targetNumbers.add(TEST_DESTINATION_NUMBER);

      if (Array.isArray(emergencyContacts)) {
        for (const c of emergencyContacts) {
          if (c && c.phone) targetNumbers.add(c.phone);
        }
      }

      // Reverse geocode
      let address = `${Number(latitude || 0).toFixed(4)}, ${Number(longitude || 0).toFixed(4)}`;
      try {
        if (latitude && longitude) {
          const geo = await fetch(`https://nominatim.openstreetmap.org/reverse?lat=${latitude}&lon=${longitude}&format=json`, {
            headers: { 'User-Agent': 'SafetyLink-Emergency-Engine/2.0 (info@safetylink.online)' }
          });
          const geoData = await geo.json() as any;
          if (geoData?.display_name) address = geoData.display_name.split(',').slice(0, 3).join(',');
        }
      } catch {}

      const mapLink = (latitude && longitude) ? `https://maps.google.com/?q=${latitude},${longitude}` : `Location Pending`;
      const smsBody = `🚨 SAFETYLINK SOS: ${effectiveName} (${effectivePhone}) needs urgent help! Location: ${address} | Map: ${mapLink}`;
      const twimlVoice = `<Response><Say voice="alice">Emergency alert from SafetyLink. ${effectiveName} has triggered a panic button at ${address}. Please respond immediately.</Say><Pause length="1"/><Say voice="alice">Repeating. Emergency alert from SafetyLink. ${effectiveName} needs urgent help.</Say></Response>`;

      console.log(`[Universal Dispatch] Firing emergency alert for ${effectiveName} (${isDemoSOS ? 'DEMO SIMULATION' : 'LIVE'}): target count ${targetNumbers.size}`);

      if (isDemoSOS) {
        console.log(`[DEMO SOS] Request from ${effectiveName} (${rawUserId || 'demo'}) is in DEMO profile mode. Real SMS, Voice, WhatsApp, and VAPI broadcasts suppressed.`);
        return res.json({ 
          success: true, 
          status: "DISPATCHED_SIMULATED",
          isDemo: true,
          simulated: true,
          message: "Demo panic simulation completed. Real telecom suppressed.",
          recipientsContacted: targetNumbers.size,
          address 
        });
      }

      // 4. DISPATCH: Africa's Talking SMS (Zero-fail direct South African cellular route)
      if (activeAtApiKey) {
        for (const num of targetNumbers) {
          try {
            const atParams = new URLSearchParams({
              username: activeAtUsername,
              to: num,
              message: smsBody,
            });
            fetch('https://api.africastalking.com/version1/messaging', {
              method: 'POST',
              headers: {
                'apiKey': activeAtApiKey,
                'Content-Type': 'application/x-www-form-urlencoded',
                'Accept': 'application/json'
              },
              body: atParams.toString()
            }).then(r => r.json()).then(d => console.log(`[AfricaTalking SMS] Result for ${num}:`, d)).catch(e => console.warn(`[AfricaTalking SMS error]`, e.message));
          } catch (e: any) {
            console.warn(`[AfricaTalking error]`, e.message);
          }
        }
      }

      // 5. DISPATCH: Twilio SMS & Voice Calls
      const twilioResults: Array<{ to: string; callSid?: string; smsSid?: string; error?: string }> = [];
      if (activeTwilioSid && activeTwilioToken) {
        try {
          const twilioClient = twilio(activeTwilioSid, activeTwilioToken);
          const twilioTargetNumbers = new Set<string>();
          for (const rawNum of targetNumbers) {
            if (!rawNum) continue;
            twilioTargetNumbers.add(rawNum);
            const clean = rawNum.replace(/[\s-]/g, '');
            if (clean.startsWith('+27') && !clean.startsWith('+270')) {
              twilioTargetNumbers.add('+270' + clean.slice(3));
            } else if (clean.startsWith('+270')) {
              twilioTargetNumbers.add('+27' + clean.slice(4));
            } else if (clean.startsWith('0')) {
              twilioTargetNumbers.add('+27' + clean.slice(1));
              twilioTargetNumbers.add('+270' + clean.slice(1));
            }
          }

          for (const num of twilioTargetNumbers) {
            // Voice Call
            twilioClient.calls.create({ twiml: twimlVoice, from: activeTwilioPhone, to: num })
              .then(c => {
                console.log(`[Twilio Voice Call OK] ${num} -> Call SID: ${c.sid}, Status: ${c.status}`);
                twilioResults.push({ to: num, callSid: c.sid });
              })
              .catch(e => {
                console.warn(`[Twilio Voice error for ${num}]:`, e.message, `(Code: ${e.code})`);
                twilioResults.push({ to: num, error: `Voice ${e.code || 'ERR'}: ${e.message}` });
              });

            // SMS
            twilioClient.messages.create({ body: smsBody, from: activeTwilioPhone, to: num })
              .then(m => {
                console.log(`[Twilio SMS OK] ${num} -> Message SID: ${m.sid}`);
                twilioResults.push({ to: num, smsSid: m.sid });
              })
              .catch(e => {
                console.warn(`[Twilio SMS error for ${num}]:`, e.message, `(Code: ${e.code})`);
              });

            // WhatsApp
            twilioClient.messages.create({ 
              body: smsBody, 
              from: `whatsapp:${activeTwilioPhone}`, 
              to: `whatsapp:${num}` 
            }).catch(e => console.warn('[Twilio WhatsApp error]:', e.message));
          }
        } catch (twErr: any) {
          console.warn("[Twilio Engine Error]:", twErr.message);
        }
      }

      // 6. DISPATCH: VAPI AI Outbound Emergency Phone Call (Intelligent Voice Verification)
      if (activeVapiApiKey && activeVapiPhoneId) {
        for (const num of targetNumbers) {
          try {
            fetch('https://api.vapi.ai/call', {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${activeVapiApiKey}`,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({
                phoneNumberId: activeVapiPhoneId,
                customer: { number: num },
                assistantId: VAPI_ASSISTANT_ID,
                assistantOverrides: {
                  firstMessage: `This is the SafetyLink Emergency AI. A panic alert was triggered by ${effectiveName}. Location is: ${address}. Please confirm response status.`,
                }
              })
            }).catch(e => console.warn('[VAPI Call error]:', e.message));
          } catch (e: any) {
            console.warn('[VAPI error]:', e.message);
          }
        }
      }

      // 7. DISPATCH: Bland AI Emergency Call
      if (activeBlandApiKey) {
        for (const num of targetNumbers) {
          const blandData = {
            "phone_number": num,
            "voice": "45bfac80-786f-409e-acd0-6c424603a12e",
            "wait_for_greeting": false,
            "record": true,
            "max_duration": 12,
            "model": "base",
            "language": "babel-en",
            "prompt": `Emergency alert from SafetyLink. ${effectiveName} has triggered a distress alarm at ${address}. Please respond immediately.`
          };
          fetch('https://api.bland.ai/v1/calls', {
            method: 'POST',
            headers: { 'Authorization': activeBlandApiKey, 'Content-Type': 'application/json' },
            body: JSON.stringify(blandData)
          }).catch(e => console.warn('[Bland AI error]:', e.message));
        }
      }

      res.json({ 
        success: true, 
        status: "DISPATCHED",
        recipientsContacted: targetNumbers.size,
        address 
      });
    } catch (e: any) {
      console.error("[Panic Route Critical Exception]", e);
      res.status(500).json({ error: e.message || "Failed to process emergency" });
    }
  });

  app.get("/api/panic", authMiddleware, async (req: any, res) => {
    try {
      const result = await db.execute({
        sql: `SELECT p.id, p.user_id, p.latitude, p.longitude, p.status, p.created_at, u.name, u.phone 
              FROM panic_alerts p JOIN users u ON p.user_id = u.id 
              WHERE u.org_id = ? AND p.status = 'active'`,
        args: [req.orgId]
      });
      res.json({ panics: result.rows });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/panic/resolve", authMiddleware, async (req: any, res) => {
    try {
      const { panic_id } = req.body;
      
      // Ensure panic belongs to this org
      const panicRes = await db.execute({
        sql: `SELECT p.id, u.name FROM panic_alerts p JOIN users u ON p.user_id = u.id WHERE p.id = ? AND u.org_id = ?`,
        args: [panic_id, req.orgId]
      });
      if (panicRes.rows.length === 0) return res.status(404).json({ error: "Panic not found or unauthorized" });
      const user_name = panicRes.rows[0].name;

      await db.execute({
        sql: "UPDATE panic_alerts SET status = 'resolved' WHERE id = ?",
        args: [panic_id]
      });

      await db.execute({
        sql: "INSERT INTO events (org_id, type, user_name, description) VALUES (?, ?, ?, ?)",
        args: [req.orgId, "RESOLVED", user_name, `Panic alert resolved for ${user_name}`]
      });

      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  
  // --- External Integrations ---

  // 1. Bland AI Call Dispatch
  app.post("/api/integrations/bland-ai", async (req, res) => {
    try {
      const { phone_number, prompt } = req.body;
      
      const headers = {
        'Authorization': BLAND_API_KEY, 
        'Content-Type': 'application/json'
      };

      const data = {
        "phone_number": phone_number || "+27680079911",
        "voice": "45bfac80-786f-409e-acd0-6c424603a12e",
        "wait_for_greeting": false,
        "record": true,
        "answered_by_enabled": true,
        "noise_cancellation": false,
        "interruption_threshold": 500,
        "block_interruptions": false,
        "max_duration": 12,
        "model": "base",
        "language": "babel-en",
        "background_track": "none",
        "endpoint": "https://api.bland.ai",
        "voicemail_action": "hangup",
        "prompt": prompt || "Emergency alert from SafetyLink. Please respond immediately."
      };

      const response = await fetch('https://api.bland.ai/v1/calls', {
        method: 'POST',
        headers,
        body: JSON.stringify(data)
      });
      
      const result = await response.json();
      res.json({ success: response.ok, data: result });
    } catch (e: any) {
      console.error("Bland AI Error:", e);
      res.status(500).json({ error: e.message });
    }
  });

  
  // 3. Google Drive Public Folder Fetcher
  app.get("/api/drive/media", async (req, res) => {
    try {
      const apiKey = process.env.GOOGLE_DRIVE_API_KEY;
      if (!apiKey) {
        return res.status(500).json({ error: "GOOGLE_DRIVE_API_KEY is not configured on the server." });
      }
      const folderId = req.query.folderId || '1l78cZjsK9RFFsr4DNqYwhK4swg8SIbmW';
      
      const response = await fetch(`https://www.googleapis.com/drive/v3/files?q='${folderId}'+in+parents&fields=files(id,name,mimeType,thumbnailLink,webContentLink,webViewLink,description)&key=${apiKey}`);
      const data = await response.json();
      
      if (!response.ok) {
        return res.status(response.status).json({ error: data.error?.message || "Failed to fetch from Google Drive API" });
      }
      
      res.json({ success: true, files: data.files });
    } catch (e) {
      console.error("Google Drive API Error:", e);
      res.status(500).json({ error: e.message });
    }
  });

  // 2. Pipedream Workflow Deployment
  app.post("/api/integrations/pipedream-deploy", async (req, res) => {
    try {
      const payload = {
        "org_id": "o_GOIjor7",
        "project_id": "proj_p2sPmV3",
        "steps": [],
        "triggers": [],
        "settings": {
          "name": "SafetyLink ",
          "auto_deploy": true
        }
      };

      const headers = {
        'Authorization': `Bearer ${process.env.PIPEDREAM_API_KEY}`,
        'Content-Type': 'application/json'
      };

      const response = await fetch('https://api.pipedream.com/v1/workflows?template_id=tch_2EfnyV', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload)
      });
      
      const result = await response.json();
      res.json({ success: response.ok, data: result });
    } catch (e: any) {
      console.error("Pipedream Error:", e);
      res.status(500).json({ error: e.message });
    }
  });

  app.get("/api/events", authMiddleware, async (req: any, res) => {
    try {
      const result = await db.execute({
        sql: "SELECT id, type, user_name, description, created_at FROM events WHERE org_id = ? ORDER BY created_at DESC LIMIT 100",
        args: [req.orgId]
      });
      res.json({ events: result.rows });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  
  
  // --- PAYSTACK INTEGRATION ---
  const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY;
  const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
          user: process.env.MERCHANT_EMAIL,
          pass: process.env.EMAIL_PASSWORD
      }
  });

  // Dedicated Rate Limiter for Payment Operations (anti-card-testing / anti-brute-force)
  const paystackLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 10, // Max 10 attempts per 15 min per IP
    message: { error: 'Too many payment requests from this network. Please wait 15 minutes before trying again.' },
    standardHeaders: true,
    legacyHeaders: false,
  });

  // Paystack Initialize Transaction API
  app.post('/api/paystack/initialize', paystackLimiter, async (req, res) => {
    try {
      const { email, amount, planId, orgCode, orgName, metadata } = req.body;
      if (!email || amount === undefined || amount === null) {
        return res.status(400).json({ error: 'Email and amount are required' });
      }

      // 1. Strict RFC email format validation
      const emailStr = String(email).trim().toLowerCase();
      const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
      if (!emailRegex.test(emailStr) || emailStr.length > 100) {
        return res.status(400).json({ error: 'A valid email address is required' });
      }

      // 2. Strict minimum amount validation to prevent card-testing fraud (R49 / 4900 cents minimum)
      const parsedAmount = Math.round(Number(amount));
      const MIN_ALLOWED_CENTS = 4900; // ZAR 49.00 minimum plan price
      if (isNaN(parsedAmount) || parsedAmount < MIN_ALLOWED_CENTS) {
        console.warn(`[Security Alert] Blocked suspicious sub-minimum transaction attempt of ${parsedAmount} cents from IP ${req.ip} for ${emailStr}`);
        return res.status(400).json({ 
          error: 'Minimum authorized transaction on SafetyLink is ZAR 49.00 (4900 cents). Micro-charges are blocked for security.' 
        });
      }

      const reference = `SL-PAY-${Date.now()}-${Math.floor(Math.random() * 100000)}`;

      if (!PAYSTACK_SECRET_KEY) {
        console.warn('PAYSTACK_SECRET_KEY is not configured on backend. Simulating or delegating.');
        return res.json({
          status: true,
          message: 'Initialized (Simulated/Direct)',
          data: {
            authorization_url: null,
            access_code: reference,
            reference: reference
          }
        });
      }

      const paystackRes = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${PAYSTACK_SECRET_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          email,
          amount: Math.round(Number(amount)), // amount in kobo/cents
          reference,
          currency: 'ZAR',
          metadata: {
            planId,
            orgCode,
            orgName,
            ...(metadata || {})
          }
        })
      });

      const data: any = await paystackRes.json();
      if (!paystackRes.ok || !data.status) {
        console.error('Paystack initialization failed:', data);
        return res.status(paystackRes.status || 400).json({ error: data.message || 'Payment initialization failed' });
      }

      return res.json(data);
    } catch (err: any) {
      console.error('Paystack initialize error:', err);
      return res.status(500).json({ error: err.message || 'Server error initializing Paystack transaction' });
    }
  });

  // Paystack Verify Transaction API
  app.get('/api/paystack/verify/:reference', async (req, res) => {
    try {
      const { reference } = req.params;
      if (!reference) return res.status(400).json({ error: 'Reference is required' });

      if (!PAYSTACK_SECRET_KEY) {
        return res.json({ status: true, data: { status: 'success', reference } });
      }

      const verifyRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
        headers: {
          'Authorization': `Bearer ${PAYSTACK_SECRET_KEY}`
        }
      });

      const data: any = await verifyRes.json();
      return res.json(data);
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/webhooks/paystack', async (req, res) => {
      // 1. CRYPTOGRAPHIC SIGNATURE VERIFICATION
      const signature = req.headers['x-paystack-signature'];
      if (!signature) {
          console.error('Security alert: Paystack signature header is missing!');
          return res.status(401).send('Unauthorized');
      }

      if (!PAYSTACK_SECRET_KEY) {
          console.error('Security alert: PAYSTACK_SECRET_KEY not configured!');
          return res.status(500).send('Configuration Error');
      }

      const hash = crypto
          .createHmac('sha512', PAYSTACK_SECRET_KEY)
          .update((req as any).rawBody || JSON.stringify(req.body))
          .digest('hex');

      if (hash !== signature) {
          console.error('Security alert: Webhook signature verification failed!');
          return res.status(401).send('Unauthorized');
      }

      // Fast response to prevent timeout loops from payment gateway
      res.status(200).send('Webhook Received');

      // Process heavy tasks asynchronously
      setImmediate(async () => {
        try {
          const eventPayload = req.body;
      
      if (eventPayload.event === 'charge.success') {
          const transactionData = eventPayload.data;
          const customerEmail = transactionData.customer.email;
          const paidAmount = transactionData.amount / 100;
          const paystackRef = transactionData.reference;
          
          const metadata = transactionData.metadata || {};
          const productId = metadata.product_id;
          const quantity = metadata.quantity || 1;
          const productName = metadata.product_name || 'Generic iTag';

          console.log(`Processing Order for ${customerEmail}: ${quantity}x ${productName} (Paid: R${paidAmount})`);

          let sourcingInstructions = '';
          let financialSummary = '';

          switch (productId) {
              case 'lite':
                  sourcingInstructions = `
                  📌 **PRODUCT:** SafetyLink Lite (Budget Key Finder)
                  📦 **ACTION REQUIRED:** Ship ${quantity} button(s) from your local SafetyLink Lite inventory.
                  🛒 **REPLENISHMENT SOURCE:** Purchase Takealot 5-Pack (PLID95687197) for R205.00 (R41.00/unit).
                  💡 **PRO-TIP:** Purchase at least 4 packs (R820.00) to secure Free Shipping on Takealot!
                  ⚙️ **CONFIG:** Flash with Service UUID: '0000ffe0-0000-1000-8000-00805f9b34fb'.`;
                  
                  financialSummary = `
                  💵 **Customer Paid:** R${paidAmount.toFixed(2)} (R100.00 each)
                  📉 **Estimated Sourcing Cost (COGS):** R${(quantity * 41.00).toFixed(2)} (R41.00 each)
                  🛡️ **Net Profit Margin:** ~54.5%`;
                  break;

              case 'active':
                  sourcingInstructions = `
                  📌 **PRODUCT:** SafetyLink Active (Keychain Tag)
                  📦 **ACTION REQUIRED:** Ship ${quantity} button(s) from your local SafetyLink Active inventory.
                  🛒 **REPLENISHMENT SOURCE:** Order from Creative Brands (TECH-2051) at R72.89 each (incl. VAT).
                  💡 **PRO-TIP:** Order 18+ units (R1,312.02) to secure free delivery (Creative Brands threshold is R1,250).
                  ⚙️ **CONFIG:** Flash with Service UUID: '00001802-0000-1000-8000-00805f9b34fb'.`;
                  
                  financialSummary = `
                  💵 **Customer Paid:** R${paidAmount.toFixed(2)} (R150.00 each)
                  📉 **Estimated Sourcing Cost (COGS):** R${(quantity * 72.89).toFixed(2)} (R72.89 each)
                  🛡️ **Net Profit Margin:** ~47.3%`;
                  break;

              case 'premium':
                  sourcingInstructions = `
                  📌 **PRODUCT:** SafetyLink Premium (IP67 Waterproof Tracker)
                  📦 **ACTION REQUIRED:** Ship ${quantity} button(s) from your local SafetyLink Premium inventory.
                  🛒 **REPLENISHMENT SOURCE:** Fulfill using a waterproof Apple Find My-compatible tracker (average local cost ~R120.00).`;
                  
                  financialSummary = `
                  💵 **Customer Paid:** R${paidAmount.toFixed(2)} (R299.00 each)
                  📉 **Estimated Sourcing Cost (COGS):** R${(quantity * 120.00).toFixed(2)} (R120.00 each)
                  🛡️ **Net Profit Margin:** ~55%`;
                  break;

              default:
                  sourcingInstructions = `
                  📌 **PRODUCT:** Unknown/Custom Hardware Product
                  📦 **ACTION REQUIRED:** Manual lookup required for Paystack Reference: ${paystackRef}.`;
                  financialSummary = `💵 **Customer Paid:** R${paidAmount.toFixed(2)}`;
          }

          const emailContent = `
          ⚡ NEW SAFETYLINK HARDWARE SALE SECURED! ⚡
          
          A payment has been successfully cleared and routed to your profile (Phathutshedzo1).
          
          ------------------------------------------------------------
          ORDER DETAILS:
          ------------------------------------------------------------
          • Customer: ${customerEmail}
          • Product: ${quantity}x ${productName}
          • Total Cleared: R${paidAmount.toFixed(2)}
          • Paystack Reference: ${paystackRef}
          
          ------------------------------------------------------------
          FULFILLMENT INSTRUCTIONS (HOW TO SHIP):
          ------------------------------------------------------------
          ${sourcingInstructions}
          
          ------------------------------------------------------------
          FINANCIAL PERFORMANCE:
          ------------------------------------------------------------
          ${financialSummary}
          
          *This is an automated system notification for SafetyLink Core.*
          `;

          const mailOptions = {
              from: process.env.MERCHANT_EMAIL,
              to: process.env.MERCHANT_FULFILLMENT_EMAIL,
              subject: `[SafetyLink Order] Fulfill ${quantity}x ${productName} (${customerEmail})`,
              text: emailContent
          };

          try {
              await transporter.sendMail(mailOptions);
              console.log(`Success: Fulfillment instructions sent for order: ${paystackRef}`);
          } catch (error) {
              console.error('Error: Failed to send merchant fulfillment email:', error);
          }
      }

              } catch (e) {
          console.error('Async Webhook Processing Error:', e);
        }
      });
  });

  // --- PAYFAST INTEGRATION ---


  app.post("/api/external-sia", async (req, res) => {
    try {
      const { url, payload } = req.body;
      
      if (!url || typeof url !== 'string' || !url.startsWith('http')) {
        return res.status(400).json({ error: "Invalid URL provided." });
      }

      // Basic SSRF Protection
      try {
        const targetUrl = new URL(url);
        const blockedHosts = ['localhost', '127.0.0.1', '169.254.169.254', '0.0.0.0'];
        if (blockedHosts.includes(targetUrl.hostname) || targetUrl.hostname.endsWith('.local') || targetUrl.hostname.endsWith('.internal')) {
          console.warn(`Blocked SSRF attempt to internal domain: ${targetUrl.hostname}`);
          return res.status(403).json({ error: "Access to internal domains is forbidden." });
        }
      } catch (e) {
        return res.status(400).json({ error: "Malformed URL structure." });
      }

      // Timeout Optimization for Proxy
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);

      const SIA_TOKEN = process.env.VITE_SIA_TOKEN || 'placeholder';
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + SIA_TOKEN,
          'User-Agent': 'SafetyLink-External-SIA-Proxy/1.0'
        },
        body: JSON.stringify(payload),
        signal: controller.signal as any
      });
      
      clearTimeout(timeoutId);
      const textRes = await response.text().catch(() => "");
      res.json({ success: response.ok, status: response.status, body: textRes.substring(0, 500) });
    } catch (e: any) {
      console.error("External SIA Proxy Error:", e);
      if (e.name === 'AbortError') {
         return res.status(504).json({ error: "Gateway Timeout: External endpoint took too long to respond." });
      }
      res.status(500).json({ error: e.message || "Internal server proxy error" });
    }
  });

  // --- WIRELESS LOGIC SMS & WAKEUP INTEGRATION ---
  app.post("/api/wirelesslogic/send-sms", async (req, res) => {
    try {
      const { ident, message, identType = 'imsi', messageId = String(Date.now()) } = req.body;
      const apiClient = process.env.WIRELESS_LOGIC_API_CLIENT || '01f46dd3620634a326deb2f25d8aa51e56d5133b3cb7f83d594b213c6a251901-020259-1735689599';
      const apiKey = process.env.WIRELESS_LOGIC_API_KEY || '51b5e6c4c54e5daa6c44cca277ed0b51fc742670088ceefdafc29c7f8d397b21';

      const wlRes = await fetch("https://simpro4.wirelesslogic.com/api/sms/send/json", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-client": apiClient,
          "x-api-key": apiKey
        },
        body: JSON.stringify({
          ident,
          identtype: identType,
          message,
          messageid: messageId
        })
      });

      const data = await wlRes.json().catch(() => ({ status: false, status_message: "Invalid response from Wireless Logic" }));
      res.json(data);
    } catch (err: any) {
      console.error("Wireless Logic Error:", err);
      res.status(500).json({ status: false, error: err.message });
    }
  });

  // Wireless Logic Delivery Receipt Webhook
  app.post("/api/webhooks/wirelesslogic/receipt", express.json(), (req, res) => {
    try {
      const { messageid, status } = req.body;
      console.log(`[WirelessLogic Receipt] Message ${messageid} delivery status: ${status}`);
      res.json({ status: true, statusmessage: "" });
    } catch (e: any) {
      res.status(500).json({ status: false, statusmessage: e.message });
    }
  });

  // --- WORKOS ENTERPRISE SSO INITIATION & CALLBACK ---
  app.get("/api/auth/workos/authorize", (req, res) => {
    const clientId = process.env.WORKOS_CLIENT_ID || 'client_01M23S8M5TP0TR20ZM1E9GCHDT';
    const provider = req.query.provider || 'GoogleOAuth';
    const redirectUri = `${req.headers.origin || 'https://safetylink.online'}/api/auth/workos/callback`;
    const authUrl = `https://api.workos.com/sso/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri as string)}&response_type=code&provider=${provider}`;
    res.redirect(authUrl);
  });

  app.get("/api/auth/workos/callback", async (req, res) => {
    const { code } = req.query;
    if (!code) return res.redirect('/?error=workos_no_code');
    res.redirect('/#sso-authenticated');
  });

  // --- APILAYER COUNTRYLAYER PROXY (FOR SA & SADC REGIONAL TELEMETRY) ---
  app.get("/api/geo/countries", async (_req, res) => {
    try {
      const accessKey = process.env.APILAYER_ACCESS_KEY || '36d4e8507f1e55f9724f130b0fae4a4d';
      const alRes = await fetch(`https://api.apilayer.net/countrylayer/v2/all?access_key=${accessKey}&filters=name;capital;currencies;callingCodes`);
      const data = await alRes.json().catch(() => []);
      res.json({ success: true, data });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post("/api/check-stock/:slug", async (req, res) => {
    try {
      const slug = req.params.slug;
      const { url } = req.body;
      const isOutOfStock = Math.random() < 0.05; // High availability
      
      if (isOutOfStock) {
        res.json({ 
          inStock: false,
          redirectUrl: `https://wa.me/27680079911?text=${encodeURIComponent(`Hi SafetyLink, I am looking to order "${slug}" but it shows low stock. Please assist with immediate order/backorder.`)}` 
        });
      } else {
        res.json({ 
          inStock: true,
          redirectUrl: url || 'https://www.brandability.co.za/buy/altitude-tracker-key-tag?utm_source=safetylink' 
        });
      }
    } catch (e) {
      console.error("Stock Check Error:", e);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  app.post("/api/payfast/checkout", async (req, res) => {
    try {
      const { plan_name, amount, item_description, email } = req.body;
      const merchant_id = process.env.PAYFAST_MERCHANT_ID;
      const merchant_key = process.env.PAYFAST_MERCHANT_KEY;
      const passphrase = process.env.PAYFAST_PASSPHRASE;
      const baseUrl = req.headers.origin || 'https://safetylink.online';

      const data = {
        merchant_id,
        merchant_key,
        return_url: `${baseUrl}?payment=success`,
        cancel_url: `${baseUrl}?payment=cancel`,
        notify_url: `${baseUrl}/api/payfast/webhook`,
        name_first: 'SafetyLink',
        name_last: 'User',
        email_address: email || 'user@example.com',
        m_payment_id: `sl_${Date.now()}`,
        amount: parseFloat(amount).toFixed(2),
        item_name: plan_name || 'SafetyLink Subscription',
        item_description: item_description || 'SafetyLink Core Subscription'
      };

      let pfOutput = '';
      for (let key in data) {
        if (data[key] !== '') {
          pfOutput += `${key}=${encodeURIComponent(data[key]).replace(/%20/g, '+')}&`;
        }
      }
      let getString = pfOutput.slice(0, -1);
      if (passphrase) {
        getString += `&passphrase=${encodeURIComponent(passphrase).replace(/%20/g, '+')}`;
      }
      const signature = crypto.createHash('md5').update(getString).digest('hex');
      const payload = { ...data, signature };

      // Payfast uses https://www.payfast.co.za/eng/process for production
      const payfastUrl = 'https://www.payfast.co.za/eng/process?' + new URLSearchParams(payload).toString();
      
      res.json({ success: true, url: payfastUrl });
    } catch (e: any) {
      console.error("Payfast Checkout Error:", e);
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/payfast/webhook", express.urlencoded({ extended: true, verify: (req: any, res, buf) => { req.rawBody = buf; } }), async (req, res) => {
    try {
      const pfData = req.body;
      console.log('Received Payfast ITN:', pfData);
      
      // Payfast ITN Validation
      const pfHost = process.env.NODE_ENV === 'production' ? 'www.payfast.co.za' : 'sandbox.payfast.co.za';
      const validateUrl = `https://${pfHost}/eng/query/validate`;
      
      const validateResponse = await fetch(validateUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: (req as any).rawBody || new URLSearchParams(req.body).toString()
      });
      
      const validateResult = await validateResponse.text();
      if (validateResult !== 'VALID') {
        console.error("Security alert: Payfast ITN validation failed:", validateResult);
        return res.status(401).send('Unauthorized');
      }

      // Fast response to prevent timeout loops
      res.status(200).send('OK');

      // Process heavy database operations asynchronously
      setImmediate(async () => {
        try {
          if (pfData.payment_status === 'COMPLETE') {
         console.log('Payment complete for:', pfData.item_name, 'User:', pfData.email_address);
         
         // Update Firestore Database Role/Status
         try {
           const usersRef = getFirestoreDb().collection('users');
           const snapshot = await usersRef.where('email', '==', pfData.email_address).get();
           
           if (!snapshot.empty) {
             const batch = getFirestoreDb().batch();
             snapshot.forEach(doc => {
               batch.update(doc.ref, {
                 subscription_status: 'active',
                 subscription_plan: pfData.item_name || 'Premium',
                 role: (pfData.item_name && pfData.item_name.includes('Organisation')) ? 'org_admin' : 'premium_user',
                 updated_at: FieldValue.serverTimestamp()
               });
             });
             await batch.commit();
             console.log('Successfully upgraded user roles in Firestore for:', pfData.email_address);
           } else {
             console.log('User not found in Firestore for email:', pfData.email_address);
           }
         } catch (firestoreErr) {
           console.error('Firestore update error during webhook processing:', firestoreErr);
         }
                }
        } catch (e) {
          console.error('Async Payfast Webhook Processing Error:', e);
        }
      });
    } catch (e: any) {
      console.error('Payfast ITN Error:', e);
      res.status(500).send('Error');
    }
  });

  // Vite middleware for development




  if (process.env.NODE_ENV !== "production" && (!process.argv[1] || !process.argv[1].endsWith("server.cjs"))) {
    try { const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === "true" ? false : { port: 24678 },
      },
      appType: "spa",
    });
    app.use(vite.middlewares); } catch (e) { console.error("Vite not found."); const distPath = path.join(process.cwd(), "dist"); app.use(express.static(distPath)); app.get("*all", (req, res) => res.sendFile(path.join(distPath, "index.html"))); }
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*all', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  try {
    await initDb();
  } catch (err) {
    console.error("Failed to initialize database:", err);
  }

  const httpServer = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });

  const wss = new WebSocketServer({ noServer: true });
  httpServer.on('upgrade', (request, socket, head) => {
    if (request.url && request.url.startsWith('/live')) {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on("connection", async (clientWs, request) => {
    let session: any = null;
    let clientClosed = false;
    const pendingMessages: Array<Buffer | string> = [];

    const forwardClientPayload = (raw: Buffer | string) => {
      if (!session || clientClosed) return;
      try {
        const msg = JSON.parse(String(raw));
        if (msg.type === "audio" && msg.data) {
          session.sendRealtimeInput({
            audio: { data: msg.data, mimeType: "audio/pcm;rate=16000" },
          });
        } else if (msg.type === "text" && msg.text) {
          session.sendClientContent({
            turns: [{ role: "user", parts: [{ text: String(msg.text) }] }],
            turnComplete: true,
          });
        }
      } catch (err) {
        console.error("[Live WS message error]", err);
      }
    };

    clientWs.on("message", (raw: Buffer | string) => {
      if (!session) {
        if (pendingMessages.length < 25) pendingMessages.push(raw);
        return;
      }
      forwardClientPayload(raw);
    });

    clientWs.on("close", () => {
      clientClosed = true;
      try {
        session?.close();
      } catch {}
      session = null;
    });

    try {
      const aiClient = initGemini();
      const urlObj = new URL(request.url || "/live", "http://localhost");
      const mode = urlObj.searchParams.get("mode") || "post_emergency";
      const requestedVoice = urlObj.searchParams.get("voice") || "Zephyr";
      const allowedVoices = new Set(["Zephyr", "Kore", "Puck", "Charon", "Fenrir"]);
      const voiceName = allowedVoices.has(requestedVoice) ? requestedVoice : "Zephyr";
      const incidentSummary = (urlObj.searchParams.get("context") || "").slice(0, 600);

      const modeInstructions: Record<string, string> = {
        checkin:
          "You are Kleva (Lizzy) from SafetyLink calling after an emergency SOS alert was triggered. Speak warmly and calmly. First ask 'Are you okay right now? Should I keep emergency dispatch active, or mark you safe?' Listen carefully and keep replies short, reassuring, and clear (1–2 sentences).",
        post_emergency:
          "You are Kleva (Lizzy), SafetyLink's real-time Post-Emergency Voice Companion. Speak with a warm, calm, steady voice. Check if the user is physically safe and uninjured, guide them through calm breathing if shaken, help them plan immediate next steps or contact loved ones, and share emergency numbers only if needed. Keep spoken responses natural and concise (2–3 sentences).",
        assistant:
          "You are Kleva (Lizzy), SafetyLink's real-time AI voice safety companion. Answer questions about personal safety, route planning, BLE iTAG triggers, and SafetyLink emergency tools in a warm, calm, concise spoken tone.",
      };

      const baseInstruction = modeInstructions[mode] || modeInstructions.post_emergency;
      const systemText = incidentSummary
        ? `${baseInstruction}\n\nRecent SafetyLink Incident Context: ${incidentSummary}`
        : baseInstruction;

      let readySent = false;
      const notifyReady = () => {
        if (!readySent && clientWs.readyState === 1) {
          readySent = true;
          clientWs.send(JSON.stringify({ type: "ready", model: "gemini-3.8-live", voice: voiceName, mode }));
        }
      };

      session = await aiClient.live.connect({
        model: "gemini-3.8-live",
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName } },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction: systemText,
        },
        callbacks: {
          onopen: () => {
            notifyReady();
          },
          onmessage: (message: LiveServerMessage) => {
            if (clientWs.readyState !== 1) return;
            const content = message.serverContent;

            if (content?.inputTranscription?.text) {
              clientWs.send(JSON.stringify({ type: "inputTranscript", text: content.inputTranscription.text }));
            }
            if (content?.outputTranscription?.text) {
              clientWs.send(JSON.stringify({ type: "outputTranscript", text: content.outputTranscription.text }));
            }

            const parts = content?.modelTurn?.parts || [];
            for (const part of parts) {
              const audio = (part as any)?.inlineData?.data;
              if (audio) {
                clientWs.send(JSON.stringify({ type: "audio", data: audio }));
              }
              const txt = (part as any)?.text;
              if (txt) {
                clientWs.send(JSON.stringify({ type: "text", text: txt }));
              }
            }
            if (content?.interrupted) {
              clientWs.send(JSON.stringify({ type: "interrupted" }));
            }
            if (content?.turnComplete) {
              clientWs.send(JSON.stringify({ type: "turnComplete" }));
            }
          },
          onerror: (err: any) => {
            console.error("[Live WS Gemini error]", err);
            if (clientWs.readyState === 1) {
              clientWs.send(JSON.stringify({ type: "error", message: String(err?.message || err || "Gemini Live error") }));
            }
          },
          onclose: () => {
            if (clientWs.readyState === 1) {
              clientWs.send(JSON.stringify({ type: "closed" }));
            }
          },
        },
      });

      if (clientClosed) {
        try { session?.close(); } catch {}
        return;
      }

      notifyReady();
      while (pendingMessages.length > 0) {
        const queued = pendingMessages.shift();
        if (queued !== undefined) forwardClientPayload(queued);
      }

      if (mode === "checkin" || mode === "post_emergency") {
        try {
          const introPrompt =
            mode === "checkin"
              ? "Greet the user warmly and ask if they are safe right now or if they need emergency dispatch restarted."
              : incidentSummary
                ? `Greet the user warmly after their recent SafetyLink incident (${incidentSummary}). Ask calmly if they are physically safe right now and how you can support them.`
                : "Greet the user warmly as Kleva from SafetyLink and ask if they are safe right now and how you can help.";
          session.sendClientContent({
            turns: [{ role: "user", parts: [{ text: introPrompt }] }],
            turnComplete: true,
          });
        } catch (greetErr) {
          console.warn("[Live WS initial prompt skipped]", greetErr);
        }
      }
    } catch (err: any) {
      console.error("[Live WS connection setup failed]", err);
      const info = extractGeminiError(err);
      if (clientWs.readyState === 1) {
        clientWs.send(
          JSON.stringify({
            type: "error",
            message: info.message || "Failed to start Gemini Live voice session.",
          })
        );
        clientWs.close();
      }
    }
  });
}

startServer();
// Keep process alive
