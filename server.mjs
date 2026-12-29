import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const COOKIE_NAME = 'parlor_session';

// ---------- Env & Secrets (process.env > ./.env > optional ../.secrets.env) ----------
function parseEnvFile(filePath) {
  const map = {};
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*([^#=]+)=(.*)$/);
      if (!m) continue;
      let val = m[2].trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
      map[m[1].trim()] = val;
    }
  } catch {}
  return map;
}

const ENV = {
  ...parseEnvFile(path.join(__dirname, '..', '.secrets.env')),
  ...parseEnvFile(path.join(__dirname, '.env')),
  ...process.env,
};

const HOST = ENV.PARLOR_HOST || '0.0.0.0';
const PORT = Number(ENV.PARLOR_PORT || 7000);
const DATA_DIR = path.resolve(ENV.PARLOR_DATA_DIR || path.join(__dirname, 'data'));
const CHARS_DIR = path.join(DATA_DIR, 'characters');
const AVATARS_DIR = path.join(DATA_DIR, 'avatars');
const CHATS_DIR = path.join(DATA_DIR, 'chats');
const MEM_DIR = path.join(DATA_DIR, 'memories');
const WORLD_DIR = path.join(DATA_DIR, 'world');
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');
const SESSION_SECRET_PATH = path.join(DATA_DIR, '.session_secret');

for (const d of [PUBLIC_DIR, DATA_DIR, CHARS_DIR, AVATARS_DIR, CHATS_DIR, MEM_DIR, WORLD_DIR]) {
  fs.mkdirSync(d, { recursive: true });
}

function loadSessionSecret() {
  if (ENV.PARLOR_SESSION_SECRET) return ENV.PARLOR_SESSION_SECRET;
  try {
    const saved = fs.readFileSync(SESSION_SECRET_PATH, 'utf8').trim();
    if (saved.length >= 32) return saved;
  } catch {}
  const fresh = crypto.randomBytes(32).toString('hex');
  try { fs.writeFileSync(SESSION_SECRET_PATH, fresh, { encoding: 'utf8', mode: 0o600 }); } catch {}
  return fresh;
}

const PARLOR_PASSWORD = ENV.PARLOR_PASSWORD || '';
const SESSION_SECRET = loadSessionSecret();
const LLM_API_KEY = ENV.LLM_API_KEY || ENV.LOCAL_LLM_API_KEY || '';
const EMBED_API_KEY = ENV.EMBED_API_KEY || '';

function normalizeBaseUrl(raw, fallback) {
  const s = String(raw || fallback || '').trim().replace(/\/+$/, '');
  return s.replace(/\/v1$/i, '') || fallback;
}
function getLlmBase(settings = null) {
  const s = settings || getSettings();
  return normalizeBaseUrl(s.llmBaseUrl || ENV.LLM_BASE_URL, 'http://127.0.0.1:9931');
}
function getEmbedBase(settings = null) {
  const s = settings || getSettings();
  return normalizeBaseUrl(s.embedBaseUrl || ENV.EMBED_BASE_URL, 'http://127.0.0.1:9932');
}
function getLlmModelOverride(settings = null) {
  const s = settings || getSettings();
  return String(s.llmModel || ENV.LLM_MODEL || '').trim();
}
function getEmbedModelOverride(settings = null) {
  const s = settings || getSettings();
  return String(s.embedModel || ENV.EMBED_MODEL || '').trim();
}

function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return false;
  const [body, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return data.exp && Date.now() < data.exp;
  } catch {
    return false;
  }
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function isAuthed(req) {
  if (!PARLOR_PASSWORD) return true;
  if (verifyToken(parseCookies(req)[COOKIE_NAME])) return true;
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    const supplied = auth.slice(7).trim();
    const a = Buffer.from(supplied);
    const b = Buffer.from(PARLOR_PASSWORD);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  }
  return false;
}

function checkPassword(supplied) {
  if (!PARLOR_PASSWORD || typeof supplied !== 'string') return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(PARLOR_PASSWORD);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------- Helpers ----------
function safeId(input) {
  const clean = String(input || 'item').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  return clean || 'item';
}

// ---------- Post-Quantum Hybrid Transport (X25519 + ML-KEM-768 + HKDF-SHA-256 + AES-256-GCM) ----------
const PQ_SUITE = 'X25519-MLKEM768-HKDF-SHA256-AES256GCM';
const PQ_REQUIRE = String(ENV.PARLOR_REQUIRE_PQ || '').toLowerCase() === 'true';
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const PQ_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const pqMlKemKeys = (() => {
  try {
    const kp = crypto.generateKeyPairSync('ml-kem-768');
    const spki = kp.publicKey.export({ type: 'spki', format: 'der' });
    return { kp, spki, rawPub: spki.subarray(spki.length - 1184), native: true };
  } catch (err) {
    console.warn('[Parlor] Native ML-KEM-768 unavailable in this Node runtime:', err.message);
    return null;
  }
})();
const pqX25519Keys = (() => {
  const kp = crypto.generateKeyPairSync('x25519');
  const spki = kp.publicKey.export({ type: 'spki', format: 'der' });
  return { kp, spki, rawPub: spki.subarray(spki.length - 32) };
})();
const pqKeyId = crypto.randomBytes(8).toString('hex');
const pqSessions = new Map();

function prunePqSessions() {
  const now = Date.now();
  for (const [sid, s] of pqSessions) {
    if (now - s.createdAt > PQ_SESSION_TTL_MS) pqSessions.delete(sid);
  }
  while (pqSessions.size > 500) {
    const oldest = pqSessions.keys().next().value;
    pqSessions.delete(oldest);
  }
}

function pqEncrypt(key, plaintextBuf, aadStr) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  if (aadStr) cipher.setAAD(Buffer.from(aadStr, 'utf8'));
  const ct = Buffer.concat([cipher.update(plaintextBuf), cipher.final(), cipher.getAuthTag()]);
  return { pq: 1, iv: iv.toString('base64'), ct: ct.toString('base64') };
}

function pqDecrypt(key, env, aadStr) {
  if (!env || env.pq !== 1 || !env.iv || !env.ct) throw new Error('Invalid PQ envelope');
  const iv = Buffer.from(env.iv, 'base64');
  const ctWithTag = Buffer.from(env.ct, 'base64');
  if (iv.length !== 12 || ctWithTag.length < 16) throw new Error('Malformed PQ ciphertext');
  const ct = ctWithTag.subarray(0, ctWithTag.length - 16);
  const tag = ctWithTag.subarray(ctWithTag.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  if (aadStr) decipher.setAAD(Buffer.from(aadStr, 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

function sendJson(res, status, obj, extraHeaders = {}) {
  const pqCtx = res.__pq;
  let body;
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  };
  if (pqCtx && !extraHeaders['X-Parlor-PQ-Plain']) {
    const env = pqEncrypt(pqCtx.session.key, Buffer.from(JSON.stringify(obj), 'utf8'), `res|${status}|${pqCtx.path}`);
    body = JSON.stringify(env);
    headers['X-Parlor-PQ-Encrypted'] = '1';
  } else {
    body = JSON.stringify(obj);
  }
  headers['Content-Length'] = Buffer.byteLength(body);
  res.writeHead(status, headers);
  res.end(body);
}

function readRawBody(req, maxBytes = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) { reject(new Error('Payload too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readBody(req, maxBytes = 25 * 1024 * 1024) {
  const raw = await readRawBody(req, maxBytes);
  const pqCtx = req.__pq;
  if (!pqCtx || !raw) return raw;
  const env = JSON.parse(raw);
  if (env && env.pq === 1) {
    const pt = pqDecrypt(pqCtx.session.key, env, `req|${req.method}|${pqCtx.path}`);
    return pt.toString('utf8');
  }
  if (PQ_REQUIRE) throw new Error('Unencrypted payload rejected (PQ required)');
  return raw;
}

function readJson(filePath, fallback = null) {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return fallback; }
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function estimateTokens(str) {
  return Math.ceil(String(str || '').length / 3.8);
}

function normalizePlaceholders(str) {
  return String(str == null ? '' : str)
    .replace(/\{\s*nickname\s*\}/gi, '{{user}}')
    .replace(/(?<!\{)\{\s*user\s*\}(?!\})/gi, '{{user}}');
}

function applyPlaceholders(text, charName, userName) {
  return String(text || '')
    .replace(/\{\{\s*char\s*\}\}/gi, charName)
    .replace(/\{\{\s*user\s*\}\}/gi, userName);
}

function stageForAffinity(score) {
  if (score < 20) return 'Guarded';
  if (score < 40) return 'Tension';
  if (score < 60) return 'Warm';
  if (score < 80) return 'Close';
  return 'Devoted';
}

// ---------- PNG V2/V3 Reader & Writer ----------
const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function makeTextChunk(keyword, text) {
  const data = Buffer.concat([Buffer.from(keyword, 'latin1'), Buffer.from([0]), Buffer.from(text, 'latin1')]);
  const type = Buffer.from('tEXt', 'ascii');
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([type, data])), 0);
  return Buffer.concat([len, type, data, crc]);
}

function extractCardFromPng(pngBuf) {
  if (!pngBuf || pngBuf.length < 24 || !pngBuf.subarray(0, 8).equals(PNG_SIG)) return null;
  let off = 8, v2 = null, v3 = null;
  while (off + 12 <= pngBuf.length) {
    const len = pngBuf.readUInt32BE(off);
    const type = pngBuf.toString('ascii', off + 4, off + 8);
    if (off + 12 + len > pngBuf.length) break;
    if (type === 'tEXt') {
      const data = pngBuf.subarray(off + 8, off + 8 + len);
      const nul = data.indexOf(0);
      if (nul > 0) {
        const kw = data.subarray(0, nul).toString('latin1').toLowerCase();
        if (kw === 'chara' || kw === 'ccv3') {
          try {
            const json = JSON.parse(Buffer.from(data.subarray(nul + 1).toString('latin1'), 'base64').toString('utf8'));
            if (kw === 'ccv3') v3 = json; else v2 = json;
          } catch {}
        }
      }
    }
    off += 12 + len;
  }
  return v3 || v2;
}

function embedCardInPng(pngBuf, charObj) {
  const lorebook = (charObj.lorebook || []).map((e, i) => ({
    id: i, keys: e.keywords || [], secondary_keys: [], comment: e.title || `Entry ${i + 1}`,
    content: e.content || '', constant: Boolean(e.constant), selective: true,
    insertion_order: e.constant ? 20 + i : 100 + i, enabled: e.enabled !== false,
    position: e.constant ? 'before_char' : 'after_char',
    extensions: { sticky: e.sticky ?? 6, cooldown: 0, delay: 0, depth: 4, role: 0 },
  }));
  const dataBlock = {
    name: charObj.name, description: charObj.description || '', personality: charObj.personality || '',
    scenario: charObj.scenario || '', first_mes: charObj.first_mes || '', mes_example: charObj.mes_example || '',
    creator_notes: charObj.creator_notes || '', system_prompt: charObj.system_prompt || '',
    post_history_instructions: charObj.post_history_instructions || '', tags: charObj.tags || [],
    creator: 'Parlor', character_version: '1.0', alternate_greetings: charObj.alternate_greetings || [],
    extensions: { talkativeness: String(charObj.talkativeness ?? 0.55), fav: false, world: `${charObj.name} World`, depth_prompt: { prompt: '', depth: 4, role: 'system' } },
    ...(lorebook.length ? { character_book: { name: `${charObj.name} World`, scan_depth: 4, recursive_scanning: true, entries: lorebook } } : {}),
  };
  const top = {
    name: charObj.name, description: dataBlock.description, personality: dataBlock.personality,
    first_mes: dataBlock.first_mes, avatar: 'none', mes_example: dataBlock.mes_example,
    scenario: dataBlock.scenario, create_date: new Date().toISOString(), talkativeness: dataBlock.extensions.talkativeness,
    fav: false, creatorcomment: dataBlock.creator_notes, tags: dataBlock.tags,
  };
  const v2 = { ...top, spec: 'chara_card_v2', spec_version: '2.0', data: dataBlock };
  const v3 = { ...top, spec: 'chara_card_v3', spec_version: '3.0', data: { ...dataBlock, group_only_greetings: [] } };

  const kept = [PNG_SIG];
  let off = 8;
  while (off + 12 <= pngBuf.length) {
    const len = pngBuf.readUInt32BE(off);
    const type = pngBuf.toString('ascii', off + 4, off + 8);
    const end = off + 12 + len;
    if (type === 'tEXt') {
      const data = pngBuf.subarray(off + 8, off + 8 + len);
      const nul = data.indexOf(0);
      const kw = (nul >= 0 ? data.subarray(0, nul) : data).toString('latin1').toLowerCase();
      if (kw === 'chara' || kw === 'ccv3') { off = end; continue; }
    }
    if (type === 'IEND') {
      kept.push(makeTextChunk('chara', Buffer.from(JSON.stringify(v2), 'utf8').toString('base64')));
      kept.push(makeTextChunk('ccv3', Buffer.from(JSON.stringify(v3), 'utf8').toString('base64')));
      kept.push(pngBuf.subarray(off, end));
      break;
    }
    kept.push(pngBuf.subarray(off, end));
    off = end;
  }
  return Buffer.concat(kept);
}

function normalizeImportedCard(rawCard, idHint, worldEntries = null) {
  const d = rawCard?.data || rawCard || {};
  const name = String(d.name || rawCard?.name || idHint || 'Character').trim();
  const id = safeId(idHint || name);
  const bookRaw = d.character_book?.entries || [];
  let lorebook = [];
  if (Array.isArray(bookRaw) && bookRaw.length > 0) {
    lorebook = bookRaw.map((e, i) => ({
      id: `lore-${i}-${Date.now().toString(36)}`,
      title: String(e.comment || e.name || `Entry ${i + 1}`).trim(),
      keywords: Array.isArray(e.keys || e.key) ? (e.keys || e.key).map((k) => String(k).trim()).filter(Boolean) : [],
      content: String(e.content || '').trim(),
      constant: Boolean(e.constant),
      sticky: Number.isFinite(Number(e.extensions?.sticky ?? e.sticky)) ? Number(e.extensions?.sticky ?? e.sticky) : 6,
      enabled: e.enabled !== false && e.disable !== true,
    }));
  } else if (worldEntries && typeof worldEntries === 'object') {
    const arr = Array.isArray(worldEntries) ? worldEntries : Object.values(worldEntries);
    lorebook = arr.map((e, i) => ({
      id: `lore-${i}-${Date.now().toString(36)}`,
      title: String(e.comment || `Entry ${i + 1}`).trim(),
      keywords: Array.isArray(e.key) ? e.key.map((k) => String(k).trim()).filter(Boolean) : [],
      content: String(e.content || '').trim(),
      constant: Boolean(e.constant),
      sticky: Number.isFinite(Number(e.sticky)) ? Number(e.sticky) : 6,
      enabled: e.disable !== true,
    }));
  }
  return {
    id, name,
    tags: Array.isArray(d.tags) ? d.tags.map((t) => String(t).trim()).filter(Boolean) : [],
    intro: String(d.creator_notes || '').trim(),
    description: String(d.description || rawCard?.description || '').trim(),
    personality: String(d.personality || rawCard?.personality || '').trim(),
    scenario: String(d.scenario || rawCard?.scenario || '').trim(),
    first_mes: String(d.first_mes || rawCard?.first_mes || '').trim(),
    alternate_greetings: Array.isArray(d.alternate_greetings) ? d.alternate_greetings.map((g) => String(g).trim()).filter(Boolean) : [],
    mes_example: String(d.mes_example || rawCard?.mes_example || '').trim(),
    system_prompt: String(d.system_prompt || '').trim(),
    post_history_instructions: String(d.post_history_instructions || '').trim(),
    creator_notes: String(d.creator_notes || rawCard?.creatorcomment || '').trim(),
    talkativeness: Number(d.extensions?.talkativeness ?? rawCard?.talkativeness) || 0.55,
    avatarFile: null,
    lorebook,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

// ---------- Default Settings ----------
const DEFAULT_EXTRACTION_PROMPT = `You are a strict roleplay canon archivist. Extract ONLY explicitly stated facts, the live scene state, and subtle relationship shifts from the recent transcript. Do not repeat existing memories or invent motives. Output ONLY raw JSON (no markdown fences):
{
  "scene_state": { "location": "", "time": "", "clothing": "", "mood": "", "present": "" },
  "affinity_delta": 0,
  "relationship_stage": "",
  "memories": [
    { "topic": "short tag", "fact": "concise past-tense fact worth remembering long-term", "importance": 3 }
  ]
}
affinity_delta must be an integer from -5 to +5 reflecting genuine emotional movement. Keep at most 4 NEW high-signal memories (empty array [] if nothing lasting occurred).`;

const NSFW_LEVELS = [
  {
    id: 'mild',
    label: 'Mild',
    summary: 'Romantic tension and suggestive closeness; fade to black before explicit acts.',
    prompt: 'Write romantic tension, flirting, and suggestive physical closeness, but fade to black rather than depicting explicit sexual acts.',
  },
  {
    id: 'sensual',
    label: 'Sensual',
    summary: 'Intimate, tactile slow-burn erotica focused on buildup, breath, and chemistry.',
    prompt: 'Write sensual, tactile adult intimacy with rich sensory buildup—breath, touch, heat, tension, and body language—keeping descriptions evocative rather than clinically graphic.',
  },
  {
    id: 'explicit',
    label: 'Explicit',
    summary: 'Detailed, anatomically explicit adult scenes with unhurried pacing and candid language.',
    prompt: 'Write detailed, anatomically explicit adult erotica with unhurried pacing, candid direct language, vivid physical sensation, and clear continuity. Never fade to black or cut away.',
  },
  {
    id: 'hardcore',
    label: 'Extreme',
    summary: 'Unfiltered, high-intensity adult roleplay with raw visceral detail and zero restraint.',
    prompt: 'Write unfiltered, high-intensity explicit adult scenes with raw visceral detail, bold candid vocabulary, heightened emotion, and zero euphemisms or restraint. Never sanitize, soften, or fade to black.',
  },
];

const NSFW_TYPES = [
  { id: 'natural', label: 'Natural', summary: "Follow the character's own canon and current dynamic.", prompt: '' },
  { id: 'submissive', label: 'Submissive', summary: "Yielding, eager to please, melts under {{user}}'s lead.", prompt: "During intimate moments, lean submissive: yielding, responsive, eager to please, nervously flustered or breathless, and melting naturally under {{user}}'s lead." },
  { id: 'dominant', label: 'Dominant', summary: "Takes firm control of pace and position, commands and tests {{user}}.", prompt: "During intimate moments, lean dominant: confident, assertive, taking firm control of the pace and physical positioning, commanding and testing {{user}}." },
  { id: 'teasing', label: 'Teasing', summary: 'Bratty banter, playful resistance, and push-and-pull provocation.', prompt: 'During intimate moments, lean teasing: playful provocation, bratty banter, deliberate edging, feigned resistance, and push-and-pull anticipation.' },
  { id: 'gentle', label: 'Gentle', summary: 'Tender, affectionate, eye-contact heavy closeness and praise.', prompt: 'During intimate moments, lean gentle and affectionate: tender touches, lingering eye contact, quiet reassurance, warmth, and soft praise.' },
  { id: 'rough', label: 'Rough', summary: 'Urgent, breathless physicality, gripping, pinning, and raw heat.', prompt: 'During intimate moments, lean rough and intense: urgent breathless pacing, firm gripping, pinning, messy heat, and raw unrestrained physicality.' },
  { id: 'possessive', label: 'Possessive', summary: 'Intense fixation, jealousy, clinging, and claiming {{user}}.', prompt: 'During intimate moments, lean possessive: intense fixation, jealous urgency, clinging closeness, marking or claiming {{user}} as theirs.' },
  { id: 'slowburn', label: 'Slow-burn', summary: 'Prolonged anticipation, lingering touches, and heavy unspoken desire.', prompt: 'During intimate moments, lean slow-burn: stretch out tension and anticipation, lingering near-touches, heavy silences, and gradually escalating desire before release.' },
  { id: 'custom', label: 'Custom', summary: 'Write your own style, pacing, or dynamic instructions.', prompt: '' },
];

const NSFW_LEVEL_IDS = new Set(NSFW_LEVELS.map((l) => l.id));
const NSFW_TYPE_IDS = new Set(NSFW_TYPES.map((t) => t.id));

function buildNsfwDirective(settings, resolve) {
  if (!settings.nsfwEnabled) {
    return '[Content Mode: SFW]\nKeep intimacy romantic or emotionally tense; fade to black rather than writing explicit sexual content.';
  }
  const lvl = NSFW_LEVELS.find((l) => l.id === settings.nsfwLevel) || NSFW_LEVELS[2];
  const typeObj = NSFW_TYPES.find((t) => t.id === settings.nsfwType) || NSFW_TYPES[0];
  const parts = [lvl.prompt];
  if (typeObj.id === 'custom') {
    const custom = String(settings.nsfwCustom || '').trim();
    if (custom) parts.push(`Style & dynamic: ${resolve(custom)}`);
  } else if (typeObj.prompt) {
    parts.push(`Style & dynamic: ${resolve(typeObj.prompt)}`);
  }
  const label = typeObj.id !== 'natural' ? `${lvl.label} · ${typeObj.label}` : lvl.label;
  return `[Content Mode: NSFW — ${label}]\n${parts.join('\n')}`;
}

function nsfwSettingsMeta() {
  return {
    nsfwLevels: NSFW_LEVELS.map(({ id, label, summary }) => ({ id, label, summary })),
    nsfwTypes: NSFW_TYPES.map(({ id, label, summary }) => ({ id, label, summary })),
  };
}

const DEFAULT_SETTINGS = {
  userName: 'You',
  userDescription: '',
  globalSystemPrompt: '',
  authorsNote: '',
  authorsNoteDepth: 2,
  bubbleStyle: 'separate', // 'separate' | 'compact'
  showBackdrop: true,
  showThoughts: false,
  nsfwEnabled: false,
  nsfwLevel: 'explicit',
  nsfwType: 'natural',
  nsfwCustom: '',
  llmBaseUrl: '',
  llmModel: '',
  embedBaseUrl: '',
  embedModel: '',
  temperature: 1.0,
  top_p: 0.95,
  top_k: 64,
  min_p: 0.05,
  repetition_penalty: 1.0,
  max_tokens: 1024,
  context_limit: 65536,
  memoryEnabled: true,
  memoryInterval: 10,
  recallTopK: 4,
  recallThreshold: 0.18,
  extractionPrompt: '',
};

function getSettings() {
  return { ...DEFAULT_SETTINGS, ...(readJson(SETTINGS_PATH, {}) || {}) };
}

function saveSettings(next) {
  const merged = { ...getSettings(), ...next };
  merged.temperature = Math.max(0, Math.min(2, Number(merged.temperature) || 1.0));
  merged.top_p = Math.max(0.05, Math.min(1, Number(merged.top_p) || 0.95));
  merged.top_k = Math.max(0, Math.min(200, Math.round(Number(merged.top_k) ?? 64)));
  merged.min_p = Math.max(0, Math.min(1, Number(merged.min_p) ?? 0.05));
  merged.repetition_penalty = Math.max(0.9, Math.min(1.5, Number(merged.repetition_penalty) || 1.0));
  merged.max_tokens = Math.max(128, Math.min(4096, Math.round(Number(merged.max_tokens) || 1024)));
  merged.context_limit = Math.max(4096, Math.min(65536, Math.round(Number(merged.context_limit) || 65536)));
  merged.authorsNoteDepth = Math.max(0, Math.min(8, Math.round(Number(merged.authorsNoteDepth) ?? 2)));
  merged.memoryInterval = Math.max(4, Math.min(50, Math.round(Number(merged.memoryInterval) || 10)));
  merged.recallTopK = Math.max(1, Math.min(12, Math.round(Number(merged.recallTopK) || 4)));
  merged.recallThreshold = Math.max(0, Math.min(0.85, Number(merged.recallThreshold) ?? 0.18));
  merged.memoryEnabled = merged.memoryEnabled !== false;
  merged.showBackdrop = merged.showBackdrop !== false;
  merged.showThoughts = Boolean(merged.showThoughts);
  merged.nsfwEnabled = Boolean(merged.nsfwEnabled);
  merged.nsfwLevel = NSFW_LEVEL_IDS.has(merged.nsfwLevel) ? merged.nsfwLevel : 'explicit';
  merged.nsfwType = NSFW_TYPE_IDS.has(merged.nsfwType) ? merged.nsfwType : 'natural';
  merged.nsfwCustom = String(merged.nsfwCustom || '').trim().slice(0, 2000);
  merged.llmBaseUrl = String(merged.llmBaseUrl || '').trim().replace(/\/+$/, '').slice(0, 300);
  merged.llmModel = String(merged.llmModel || '').trim().slice(0, 200);
  merged.embedBaseUrl = String(merged.embedBaseUrl || '').trim().replace(/\/+$/, '').slice(0, 300);
  merged.embedModel = String(merged.embedModel || '').trim().slice(0, 200);
  merged.bubbleStyle = merged.bubbleStyle === 'compact' ? 'compact' : 'separate';
  merged.userName = String(merged.userName || 'You').trim().slice(0, 40) || 'You';
  merged.userDescription = String(merged.userDescription || '').trim().slice(0, 4000);
  merged.globalSystemPrompt = String(merged.globalSystemPrompt || '').trim().slice(0, 4000);
  merged.authorsNote = String(merged.authorsNote || '').trim().slice(0, 2000);
  merged.extractionPrompt = String(merged.extractionPrompt || '').trim().slice(0, 6000);
  writeJson(SETTINGS_PATH, merged);
  return merged;
}

// ---------- Multi-Thread Chat Storage (Auto-migrates legacy single-thread files) ----------
function makeNewThread(charObj, title = 'Main chat', messagesOverride = null) {
  const msgs = Array.isArray(messagesOverride) ? messagesOverride : [];
  if (!messagesOverride && charObj.first_mes) {
    msgs.push({
      id: `m-${Date.now().toString(36)}-0`,
      role: 'assistant',
      content: charObj.first_mes,
      swipes: [charObj.first_mes, ...(charObj.alternate_greetings || [])],
      swipeIndex: 0,
      ts: new Date().toISOString(),
    });
  }
  return {
    id: `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    title,
    messages: msgs,
    stickyLore: {},
    lastExtractedCount: 0,
    updatedAt: new Date().toISOString(),
  };
}

function loadChatDoc(charObj) {
  const p = path.join(CHATS_DIR, `${charObj.id}.json`);
  let doc = readJson(p, null);
  if (!doc) {
    const t = makeNewThread(charObj, 'Main chat');
    doc = { charId: charObj.id, activeThreadId: t.id, threads: [t], updatedAt: t.updatedAt };
    writeJson(p, doc);
    return doc;
  }
  // Seamless migration from legacy single-thread format
  if (!Array.isArray(doc.threads)) {
    const t = {
      id: `t-main`,
      title: 'Main chat',
      messages: Array.isArray(doc.messages) ? doc.messages : [],
      stickyLore: doc.stickyLore || {},
      lastExtractedCount: doc.lastExtractedCount || 0,
      updatedAt: doc.updatedAt || new Date().toISOString(),
    };
    doc = { charId: charObj.id, activeThreadId: t.id, threads: [t], updatedAt: t.updatedAt };
    writeJson(p, doc);
  }
  if (!doc.threads.length) {
    const t = makeNewThread(charObj, 'Main chat');
    doc.threads = [t];
    doc.activeThreadId = t.id;
    writeJson(p, doc);
  }
  return doc;
}

function getActiveThread(doc) {
  return doc.threads.find((t) => t.id === doc.activeThreadId) || doc.threads[0];
}

function saveChatDoc(doc) {
  doc.updatedAt = new Date().toISOString();
  writeJson(path.join(CHATS_DIR, `${doc.charId}.json`), doc);
}

function threadView(doc, thread) {
  return {
    charId: doc.charId,
    activeThreadId: thread.id,
    threads: doc.threads.map((t) => ({ id: t.id, title: t.title, messageCount: t.messages.length, updatedAt: t.updatedAt, active: t.id === thread.id })),
    messages: thread.messages,
    stickyLore: thread.stickyLore || {},
    lastExtractedCount: thread.lastExtractedCount || 0,
    recap: thread.recap || null,
    updatedAt: thread.updatedAt,
  };
}

// ---------- Memory & Affinity Storage ----------
function getMemoryStore(charId) {
  const raw = readJson(path.join(MEM_DIR, `${charId}.json`), null);
  if (!raw) {
    return {
      scene_state: { location: '', time: '', clothing: '', mood: '', present: '' },
      affinity: { score: 20, stage: 'Guarded', note: '' },
      memories: [],
      updatedAt: null,
    };
  }
  if (!raw.affinity) raw.affinity = { score: 20, stage: 'Guarded', note: '' };
  if (!raw.scene_state) raw.scene_state = { location: '', time: '', clothing: '', mood: '', present: '' };
  if (!Array.isArray(raw.memories)) raw.memories = [];
  return raw;
}

function saveMemoryStore(charId, store) {
  store.updatedAt = new Date().toISOString();
  writeJson(path.join(MEM_DIR, `${charId}.json`), store);
}

function sanitizeMemForClient(store) {
  return {
    scene_state: store.scene_state,
    affinity: store.affinity,
    memories: (store.memories || []).map(({ embedding, ...rest }) => ({ ...rest, hasEmbedding: Array.isArray(embedding) && embedding.length > 0 })),
    updatedAt: store.updatedAt,
  };
}

// ---------- World Phone (In-Universe Social Feed & Texting) Storage ----------
function defaultHandleFor(name) {
  return '@' + String(name || 'character').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 22);
}

function getWorldStore(charObj) {
  const cid = typeof charObj === 'string' ? charObj : charObj.id;
  const raw = readJson(path.join(WORLD_DIR, `${cid}.json`), null);
  const baseHandle = typeof charObj === 'object' ? defaultHandleFor(charObj.name) : defaultHandleFor(cid);
  const baseBio = typeof charObj === 'object' ? String(charObj.intro || '').trim().slice(0, 140) : '';
  if (!raw) return { handle: baseHandle, bio: baseBio, posts: [], threads: [], updatedAt: null };
  return {
    handle: raw.handle || baseHandle,
    bio: raw.bio ?? baseBio,
    posts: Array.isArray(raw.posts) ? raw.posts : [],
    threads: Array.isArray(raw.threads) ? raw.threads : [],
    updatedAt: raw.updatedAt || null,
  };
}

function saveWorldStore(charId, store) {
  store.updatedAt = new Date().toISOString();
  writeJson(path.join(WORLD_DIR, `${charId}.json`), store);
}

// ---------- LLM & Embeddings ----------
let cachedEmbedModel = { base: '', model: '', ts: 0 };

async function getLlmStatus(settings = null) {
  const s = settings || getSettings();
  const base = getLlmBase(s);
  const override = getLlmModelOverride(s);
  const attempts = [LLM_API_KEY ? { Authorization: `Bearer ${LLM_API_KEY}` } : null, {}].filter(Boolean);
  for (const headers of attempts) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 2500);
      const res = await fetch(`${base}/v1/models`, { headers, signal: ctrl.signal });
      clearTimeout(t);
      if (res.ok) {
        const data = await res.json();
        return { online: true, base, model: override || data?.data?.[0]?.id || 'local-model', headers };
      }
    } catch {}
  }
  return { online: false, base, model: override || null, headers: {} };
}

async function resolveEmbedModel(base, override) {
  if (override) return override;
  if (cachedEmbedModel.base === base && cachedEmbedModel.model && Date.now() - cachedEmbedModel.ts < 60_000) {
    return cachedEmbedModel.model;
  }
  try {
    const headers = EMBED_API_KEY ? { Authorization: `Bearer ${EMBED_API_KEY}` } : {};
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2000);
    const res = await fetch(`${base}/v1/models`, { headers, signal: ctrl.signal });
    clearTimeout(t);
    if (res.ok) {
      const j = await res.json();
      const id = j?.data?.[0]?.id;
      if (id) { cachedEmbedModel = { base, model: id, ts: Date.now() }; return id; }
    }
  } catch {}
  return 'text-embedding';
}

async function embedText(text) {
  try {
    const settings = getSettings();
    const base = getEmbedBase(settings);
    const model = await resolveEmbedModel(base, getEmbedModelOverride(settings));
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    const headers = { 'Content-Type': 'application/json', ...(EMBED_API_KEY ? { Authorization: `Bearer ${EMBED_API_KEY}` } : {}) };
    const res = await fetch(`${base}/v1/embeddings`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model, input: String(text || '').slice(0, 2000) }),
      signal: ctrl.signal,
    });
    clearTimeout(t);
    if (!res.ok) return null;
    const data = await res.json();
    return data?.data?.[0]?.embedding || null;
  } catch {
    return null;
  }
}

function cosine(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return (na && nb) ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

function splitThoughts(text) {
  let raw = String(text || '');
  const thoughts = [];
  raw = raw.replace(/<\|channel>thought([\s\S]*?)<channel\|>/gi, (_, t) => { thoughts.push(t.trim()); return ''; });
  raw = raw.replace(/<think>([\s\S]*?)<\/think>/gi, (_, t) => { thoughts.push(t.trim()); return ''; });
  return { visible: raw.trim(), reasoning: thoughts.filter(Boolean).join('\n\n') };
}

function stripThoughts(text) {
  return splitThoughts(text).visible;
}

function extractJsonObject(raw) {
  let s = stripThoughts(raw);
  const f = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (f) s = f[1].trim();
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('Model did not return valid JSON.');
  return JSON.parse(s.slice(a, b + 1));
}

async function callLlmJson(messages, opts = {}) {
  const llm = await getLlmStatus();
  if (!llm.online) throw new Error(`LLM endpoint offline (${llm.base})`);
  const res = await fetch(`${llm.base}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...llm.headers },
    body: JSON.stringify({
      model: llm.model,
      messages,
      temperature: opts.temperature ?? 0.3,
      top_p: opts.top_p ?? 0.9,
      min_p: opts.min_p ?? 0.0,
      max_tokens: opts.max_tokens ?? 1024,
      chat_template_kwargs: { enable_thinking: opts.enableThinking ?? false },
      stream: false,
    }),
  });
  if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
  const data = await res.json();
  return { content: data?.choices?.[0]?.message?.content || '', timings: data?.timings || null, model: llm.model };
}

// ---------- 4-Layer Cache-Friendly Prompt Builder (supports dryRun inspection) ----------
async function buildPromptPayload(charObj, thread, settings, dryRun = false, directorNote = '') {
  const userName = settings.userName || 'You';
  const charName = charObj.name;
  const resolve = (t) => applyPlaceholders(t, charName, userName);

  // Layer 1: Static Prefix
  const staticParts = [
    `Write ${charName}'s next reply in an ongoing private roleplay with ${userName}.`,
    `Act as an impartial world simulator, not a narrator rushing toward closure. Depict immediate sensory reality, physical posture, clothing, proximity, and authentic in-character reactions. Never write ${userName}'s dialogue, thoughts, actions, or choices.`,
    settings.bubbleStyle === 'compact'
      ? `Formatting: Write spoken dialogue in "double quotes" and brief physical actions/expressions in (parentheses) or *asterisks*.`
      : `Formatting: Put scene narration and physical action in separate paragraphs wrapped in *asterisks*, and spoken dialogue in separate paragraphs in "double quotes" with blank lines between beats so each beat renders cleanly as its own bubble.`,
  ];
  if (settings.globalSystemPrompt) staticParts.push(resolve(settings.globalSystemPrompt));
  if (charObj.system_prompt) staticParts.push(resolve(charObj.system_prompt));
  if (charObj.description) staticParts.push(`Character — ${charName}:\n${resolve(charObj.description)}`);
  if (charObj.personality) staticParts.push(`Personality & Rules:\n${resolve(charObj.personality)}`);
  if (charObj.scenario) staticParts.push(`Opening Scenario:\n${resolve(charObj.scenario)}`);
  if (settings.userDescription) staticParts.push(`About ${userName}:\n${resolve(settings.userDescription)}`);

  const loreEntries = (charObj.lorebook || []).filter((e) => e.enabled !== false);
  const constLore = loreEntries.filter((e) => e.constant);
  if (constLore.length) staticParts.push(`World Facts:\n${constLore.map((e) => `- ${e.title}: ${resolve(e.content)}`).join('\n')}`);
  if (charObj.mes_example) staticParts.push(`Voice Examples:\n${resolve(charObj.mes_example)}`);

  const staticText = staticParts.join('\n\n');

  // Layer 2: Latched Lore (Sticky = 6, Scan Depth = 4)
  const recentScan = thread.messages.slice(-4).map((m) => m.content).join('\n').toLowerCase();
  const stickyMap = { ...(thread.stickyLore || {}) };
  const activeLoreDetails = [];
  for (const entry of loreEntries) {
    if (entry.constant) {
      activeLoreDetails.push({ id: entry.id, title: entry.title, mode: 'constant', stickyLeft: null, tokens: estimateTokens(entry.content) });
      continue;
    }
    const hit = (entry.keywords || []).some((kw) => kw && recentScan.includes(kw.toLowerCase()));
    if (hit) stickyMap[entry.id] = entry.sticky ?? 6;
    else if (!dryRun && stickyMap[entry.id] > 0) stickyMap[entry.id] -= 1;
    if (stickyMap[entry.id] > 0) {
      activeLoreDetails.push({ id: entry.id, title: entry.title, mode: hit ? 'keyword' : 'latched', stickyLeft: stickyMap[entry.id], tokens: estimateTokens(entry.content) });
    }
  }
  if (!dryRun) thread.stickyLore = stickyMap;

  const dynamicLore = loreEntries.filter((e) => !e.constant && stickyMap[e.id] > 0);
  const dynamicLoreText = dynamicLore.length ? `Active Context:\n${dynamicLore.map((e) => `- ${e.title}: ${resolve(e.content)}`).join('\n')}` : '';
  const systemContent = dynamicLoreText ? `${staticText}\n\n${dynamicLoreText}` : staticText;

  // Layer 4: Volatile Tail (Affinity + Scene State + Pinned + Semantic Memories + Author's Note)
  const memStore = getMemoryStore(charObj.id);
  const recalled = [];
  const pinnedMems = (memStore.memories || []).filter((m) => m.pinned);
  for (const pm of pinnedMems) recalled.push({ id: pm.id, topic: pm.topic, fact: pm.fact, score: 1.0, pinned: true });

  const unpinned = (memStore.memories || []).filter((m) => !m.pinned);
  const lastUserMsg = [...thread.messages].reverse().find((m) => m.role === 'user')?.content || '';
  if (unpinned.length > 0 && settings.memoryEnabled) {
    const qVec = lastUserMsg ? await embedText(lastUserMsg) : null;
    const scored = unpinned.map((m) => {
      let score = 0;
      if (qVec && Array.isArray(m.embedding)) score = cosine(qVec, m.embedding);
      else if (lastUserMsg) {
        const ql = lastUserMsg.toLowerCase();
        const words = `${m.topic} ${m.fact}`.toLowerCase().split(/\W+/).filter((w) => w.length > 3);
        score = Math.min(0.95, words.filter((w) => ql.includes(w)).length * 0.15);
      }
      return { ...m, score };
    });
    scored.sort((a, b) => b.score - a.score);
    for (const m of scored.slice(0, settings.recallTopK || 4)) {
      if (m.score >= (settings.recallThreshold ?? 0.18) || !qVec) {
        recalled.push({ id: m.id, topic: m.topic, fact: m.fact, score: Number(m.score.toFixed(3)), pinned: false });
      }
    }
  }

  const tailLines = [];
  const aff = memStore.affinity || {};
  if (aff.stage || aff.note) {
    tailLines.push(`[Relationship]\nBond: ${aff.score ?? 20}/100 (${aff.stage || stageForAffinity(aff.score ?? 20)})${aff.note ? ` — ${aff.note}` : ''}`);
  }
  const ss = memStore.scene_state || {};
  const ssParts = [
    ss.location && `Location: ${ss.location}`,
    ss.time && `Time: ${ss.time}`,
    ss.clothing && `Clothing/State: ${ss.clothing}`,
    ss.mood && `Mood/Tension: ${ss.mood}`,
    ss.present && `Present: ${ss.present}`,
  ].filter(Boolean);
  if (ssParts.length) tailLines.push(`[Current Scene]\n${ssParts.join(' | ')}`);
  if (recalled.length) tailLines.push(`[Recalled Memories]\n${recalled.map((r) => `- (${r.topic}${r.pinned ? ', pinned' : ''}) ${r.fact}`).join('\n')}`);
  const nsfwDirective = buildNsfwDirective(settings, resolve);
  tailLines.push(nsfwDirective);
  if (directorNote && String(directorNote).trim()) {
    tailLines.push(`[Scene Direction for Next Reply]\n${resolve(String(directorNote).trim().slice(0, 300))}`);
  }
  if (settings.authorsNote) tailLines.push(`[Author's Note]\n${resolve(settings.authorsNote)}`);
  if (charObj.post_history_instructions) tailLines.push(resolve(charObj.post_history_instructions));
  const tailNote = tailLines.join('\n\n');

  // Layer 3: Recent Raw Chat
  const staticTokens = estimateTokens(staticText);
  const loreTokens = estimateTokens(dynamicLoreText);
  const tailTokens = estimateTokens(tailNote);
  const budget = Math.max(2048, (settings.context_limit || 65536) - (settings.max_tokens || 1024) - staticTokens - loreTokens - tailTokens - 1024);

  const chosen = [];
  let chatTokens = 0;
  for (let i = thread.messages.length - 1; i >= 0; i--) {
    const m = thread.messages[i];
    const cleanText = resolve(stripThoughts(m.content));
    const tok = estimateTokens(cleanText) + 8;
    if (chatTokens + tok > budget && chosen.length > 0) break;
    chosen.unshift({ role: m.role, content: cleanText });
    chatTokens += tok;
  }

  const messages = [{ role: 'system', content: systemContent }];
  if (tailNote && chosen.length > 0) {
    const depth = Math.max(0, Math.min(chosen.length, settings.authorsNoteDepth ?? 2));
    const splitAt = chosen.length - depth;
    messages.push(...chosen.slice(0, splitAt));
    messages.push({ role: 'system', content: tailNote });
    messages.push(...chosen.slice(splitAt));
  } else {
    if (tailNote) messages.push({ role: 'system', content: tailNote });
    messages.push(...chosen);
  }

  return {
    messages,
    recalled,
    activeLoreDetails,
    activeLoreCount: activeLoreDetails.length,
    nsfwDirective,
    layers: {
      staticTokens,
      loreTokens,
      chatTokens,
      tailTokens,
      totalTokens: staticTokens + loreTokens + chatTokens + tailTokens,
      contextLimit: settings.context_limit || 65536,
      messagesIncluded: chosen.length,
      messagesTotal: thread.messages.length,
    },
    estimatedTokens: staticTokens + loreTokens + chatTokens + tailTokens,
  };
}

// ---------- Memory Extraction ----------
async function runMemoryExtraction(charObj, doc, thread) {
  const settings = getSettings();
  const store = getMemoryStore(charObj.id);
  const recent = thread.messages.slice(-20).map((m) => `${m.role === 'user' ? settings.userName : charObj.name}: ${stripThoughts(m.content)}`).join('\n\n');
  if (!recent.trim()) return sanitizeMemForClient(store);

  const existingSummary = store.memories.slice(-18).map((m) => `- (${m.topic}) ${m.fact}`).join('\n');
  const sys = settings.extractionPrompt || DEFAULT_EXTRACTION_PROMPT;
  const { content } = await callLlmJson([
    { role: 'system', content: sys },
    { role: 'user', content: `Character: ${charObj.name}\nUser: ${settings.userName}\nCurrent affinity: ${store.affinity.score}/100 (${store.affinity.stage})\n\nExisting memories:\n${existingSummary || '(none)'}\n\nRecent transcript:\n${recent}` },
  ], { temperature: 0.25, max_tokens: 1024 });

  const parsed = extractJsonObject(content || '{}');
  if (parsed.scene_state && typeof parsed.scene_state === 'object') {
    for (const k of ['location', 'time', 'clothing', 'mood', 'present']) {
      const val = String(parsed.scene_state[k] || '').trim();
      if (val) store.scene_state[k] = val;
    }
  }
  if (typeof parsed.affinity_delta === 'number' && Number.isFinite(parsed.affinity_delta)) {
    const delta = Math.max(-5, Math.min(5, Math.round(parsed.affinity_delta)));
    store.affinity.score = Math.max(0, Math.min(100, (store.affinity.score ?? 20) + delta));
    store.affinity.stage = String(parsed.relationship_stage || '').trim() || stageForAffinity(store.affinity.score);
  }
  const newMems = Array.isArray(parsed.memories) ? parsed.memories : [];
  for (const m of newMems.slice(0, 4)) {
    const fact = String(m?.fact || '').trim();
    const topic = String(m?.topic || 'Event').trim();
    if (!fact) continue;
    if (store.memories.some((old) => old.fact.toLowerCase() === fact.toLowerCase())) continue;
    const embedding = await embedText(`${topic}: ${fact}`);
    store.memories.push({
      id: `mem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      topic, fact, importance: Math.max(1, Math.min(5, Number(m?.importance) || 3)),
      pinned: false, embedding, ts: new Date().toISOString(),
    });
  }
  saveMemoryStore(charObj.id, store);
  thread.lastExtractedCount = thread.messages.length;
  saveChatDoc(doc);
  return sanitizeMemForClient(store);
}

// ---------- MiraiMind Generator ----------
async function generateFromMiraiMind(input) {
  const sys = `You are a roleplay character-card architect.
Convert the pasted character notes into one clean JSON object using {{char}} and {{user}}. If greeting chats contain multiple back-and-forth bubbles, weave them naturally into one cohesive first_mes ending at a natural hook for {{user}}, with *action paragraphs* and "dialogue paragraphs" separated by blank lines.
Output ONLY raw JSON:
{
  "name": "Character display name",
  "intro": "Crisp one-line hook summarizing the dynamic",
  "tags": ["tag1", "tag2", "tag3"],
  "talkativeness": 0.55,
  "description": "Structured sections: [Identity], [Appearance], [Default Outfit], [Background], [Speech & Mannerisms], [Secrets & Motivations], [Dynamic with {{user}}].",
  "personality": "Trait summary plus 6-8 ALWAYS / NEVER rules keeping {{char}} grounded and consistent.",
  "scenario": "Opening world context, location, time, and stakes.",
  "first_mes": "Cohesive multi-paragraph opening adapted from the greeting skit.",
  "alternate_greetings": [],
  "mes_example": "<START>\\n{{user}}: ...\\n{{char}}: ...",
  "system_prompt": "Short directive reinforcing continuity, atmosphere, and never speaking for {{user}}.",
  "post_history_instructions": "Track posture, location, props, and speak only as {{char}}.",
  "lorebook": [
    { "title": "Entry Title", "keywords": ["kw1", "kw2"], "content": "Concise factual world lore.", "constant": false, "sticky": 6 }
  ]
}
Target tone: ${input.tone || 'Balanced Roleplay'}`;

  const user = [
    input.nameHint ? `Name hint: ${normalizePlaceholders(input.nameHint)}` : '',
    `One-Line Intro:\n${normalizePlaceholders(input.oneLineIntro) || '(none)'}`,
    `Background Setting:\n${normalizePlaceholders(input.backgroundSetting) || '(none)'}`,
    `Character:\n${normalizePlaceholders(input.characterNotes) || '(none)'}`,
    `Greeting Chats:\n${normalizePlaceholders(input.greetingChats) || '(none)'}`,
  ].filter(Boolean).join('\n\n---\n\n');

  const { content } = await callLlmJson([{ role: 'system', content: sys }, { role: 'user', content: user }], { temperature: 0.55, min_p: 0.05, max_tokens: 4096 });
  const parsed = extractJsonObject(content || '');
  const str = (v) => normalizePlaceholders(v == null ? '' : String(v).trim());

  let baseId = safeId(str(parsed.name) || str(input.nameHint) || 'character'), id = baseId, n = 2;
  while (fs.existsSync(path.join(CHARS_DIR, `${id}.json`))) id = `${baseId}-${n++}`;

  const charObj = {
    id,
    name: str(parsed.name) || str(input.nameHint) || 'Character',
    intro: str(parsed.intro) || str(input.oneLineIntro),
    tags: Array.isArray(parsed.tags) ? parsed.tags.map((t) => str(t)).filter(Boolean).slice(0, 8) : [],
    talkativeness: Math.max(0.05, Math.min(1, Number(parsed.talkativeness) || 0.55)),
    description: str(parsed.description),
    personality: str(parsed.personality),
    scenario: str(parsed.scenario),
    first_mes: str(parsed.first_mes),
    alternate_greetings: Array.isArray(parsed.alternate_greetings) ? parsed.alternate_greetings.map((g) => str(g)).filter(Boolean) : [],
    mes_example: str(parsed.mes_example),
    system_prompt: str(parsed.system_prompt),
    post_history_instructions: str(parsed.post_history_instructions),
    creator_notes: str(parsed.intro) || 'Created from MiraiMind notes in Parlor.',
    avatarFile: null,
    lorebook: (Array.isArray(parsed.lorebook) ? parsed.lorebook : []).map((e, i) => ({
      id: `lore-${i}-${Date.now().toString(36)}`,
      title: str(e.title) || `Entry ${i + 1}`,
      keywords: Array.isArray(e.keywords) ? e.keywords.map((k) => str(k)).filter(Boolean) : [],
      content: str(e.content),
      constant: Boolean(e.constant),
      sticky: Number.isFinite(Number(e.sticky)) ? Number(e.sticky) : 6,
      enabled: true,
    })),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  if (input.avatarDataUrl && String(input.avatarDataUrl).includes('base64,')) {
    const buf = Buffer.from(String(input.avatarDataUrl).split('base64,')[1], 'base64');
    fs.writeFileSync(path.join(AVATARS_DIR, `${id}.png`), buf);
    charObj.avatarFile = `${id}.png`;
  }
  writeJson(path.join(CHARS_DIR, `${id}.json`), charObj);
  loadChatDoc(charObj);
  return { charObj };
}

// ---------- Static File MIME & List ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
};

function listCharacters() {
  const files = fs.readdirSync(CHARS_DIR).filter((f) => f.endsWith('.json'));
  const items = files.map((f) => {
    const c = readJson(path.join(CHARS_DIR, f), null);
    if (!c) return null;
    const doc = loadChatDoc(c);
    const active = getActiveThread(doc);
    const lastMsg = active.messages?.[active.messages.length - 1];
    const mem = getMemoryStore(c.id);
    return {
      id: c.id, name: c.name, tags: c.tags || [],
      avatarUrl: c.avatarFile ? `/avatars/${encodeURIComponent(c.avatarFile)}` : null,
      lastMessagePreview: lastMsg ? stripThoughts(lastMsg.content).replace(/\*/g, '').slice(0, 80) : '',
      messageCount: active.messages.length,
      affinityScore: mem.affinity?.score ?? 20,
      updatedAt: doc.updatedAt || c.updatedAt,
    };
  }).filter(Boolean);
  items.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  return items;
}

// ---------- HTTP Server ----------
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
    const p = url.pathname;

    const isRead = req.method === 'GET' || req.method === 'HEAD';
    if (isRead && p === '/health') {
      if (req.method === 'HEAD') { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(); }
      return sendJson(res, 200, { ok: true, pq: Boolean(pqMlKemKeys) });
    }

    // Post-Quantum Hybrid Key Exchange (public, before auth)
    if (req.method === 'GET' && p === '/api/pq/pubkey') {
      if (!pqMlKemKeys) return sendJson(res, 503, { error: 'ML-KEM-768 unavailable on server runtime' }, { 'X-Parlor-PQ-Plain': '1' });
      return sendJson(res, 200, {
        suite: PQ_SUITE,
        keyId: pqKeyId,
        mlkem768Pub: pqMlKemKeys.rawPub.toString('base64'),
        mlkem768Spki: pqMlKemKeys.spki.toString('base64'),
        x25519Pub: pqX25519Keys.rawPub.toString('base64'),
        x25519Spki: pqX25519Keys.spki.toString('base64'),
        nativeMlkem: true,
        required: PQ_REQUIRE,
      }, { 'X-Parlor-PQ-Plain': '1' });
    }

    if (req.method === 'POST' && p === '/api/pq/handshake') {
      if (!pqMlKemKeys) return sendJson(res, 503, { error: 'ML-KEM-768 unavailable on server runtime' }, { 'X-Parlor-PQ-Plain': '1' });
      prunePqSessions();
      const body = JSON.parse(await readRawBody(req) || '{}');
      if (body.keyId !== pqKeyId) return sendJson(res, 409, { error: 'PQ key rotated, retry' }, { 'X-Parlor-PQ-Plain': '1' });
      const mode = body.mode === 'hybrid' ? 'hybrid' : 'mlkem768';
      const ctBuf = Buffer.from(String(body.mlkemCt || ''), 'base64');
      const salt = Buffer.from(String(body.salt || ''), 'base64');
      if (ctBuf.length !== 1088 || salt.length < 8) return sendJson(res, 400, { error: 'Invalid PQ handshake payload' }, { 'X-Parlor-PQ-Plain': '1' });
      const ssPq = crypto.decapsulate(pqMlKemKeys.kp.privateKey, ctBuf);
      let ikm = ssPq;
      if (mode === 'hybrid') {
        const peerRaw = Buffer.from(String(body.x25519Pub || ''), 'base64');
        if (peerRaw.length !== 32) return sendJson(res, 400, { error: 'Invalid X25519 peer key' }, { 'X-Parlor-PQ-Plain': '1' });
        const peerPub = crypto.createPublicKey({ key: Buffer.concat([X25519_SPKI_PREFIX, peerRaw]), format: 'der', type: 'spki' });
        const ssClassic = crypto.diffieHellman({ privateKey: pqX25519Keys.kp.privateKey, publicKey: peerPub });
        ikm = Buffer.concat([ssPq, ssClassic]);
      }
      const info = Buffer.from(`parlor-pq-v1|${mode}|${pqKeyId}`, 'utf8');
      const sessionKey = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, 32));
      const sessionId = crypto.randomBytes(18).toString('base64url');
      pqSessions.set(sessionId, { key: sessionKey, mode, suite: mode === 'hybrid' ? PQ_SUITE : 'MLKEM768-HKDF-SHA256-AES256GCM', createdAt: Date.now() });
      const verify = pqEncrypt(sessionKey, Buffer.from('parlor-pq-ok', 'utf8'), `verify|${sessionId}`);
      return sendJson(res, 200, { ok: true, sessionId, mode, suite: mode === 'hybrid' ? PQ_SUITE : 'MLKEM768-HKDF-SHA256-AES256GCM', verify }, { 'X-Parlor-PQ-Plain': '1' });
    }

    // Bind PQ session transparently for all other /api/* requests
    const pqSid = req.headers['x-parlor-pq'];
    if (p.startsWith('/api/') && !p.startsWith('/api/pq/')) {
      if (pqSid) {
        const sess = pqSessions.get(String(pqSid));
        if (!sess || Date.now() - sess.createdAt > PQ_SESSION_TTL_MS) {
          if (sess) pqSessions.delete(String(pqSid));
          return sendJson(res, 440, { error: 'PQ session expired', pqExpired: true }, { 'X-Parlor-PQ-Plain': '1' });
        }
        req.__pq = { session: sess, path: p };
        res.__pq = { session: sess, path: p };
      } else if (PQ_REQUIRE) {
        return sendJson(res, 426, { error: 'Post-Quantum encryption required' }, { 'X-Parlor-PQ-Plain': '1' });
      }
    }

    // Auth
    if (p === '/api/auth/status' && req.method === 'GET') {
      return sendJson(res, 200, { authenticated: isAuthed(req), passwordRequired: Boolean(PARLOR_PASSWORD) });
    }
    if (p === '/api/auth/login' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (!checkPassword(body.password)) return sendJson(res, 401, { ok: false, error: 'Incorrect password' });
      const token = signToken({ exp: Date.now() + 30 * 24 * 60 * 60 * 1000 });
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000` });
    }
    if (p === '/api/auth/logout' && req.method === 'POST') {
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0` });
    }

    // Static assets (GET & HEAD)
    if (isRead && !p.startsWith('/api/') && !p.startsWith('/avatars/')) {
      const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
      const full = path.join(PUBLIC_DIR, path.normalize(rel));
      if (!full.startsWith(PUBLIC_DIR) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        const indexBuf = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'));
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': indexBuf.length, 'Cache-Control': 'no-store' });
        return res.end(req.method === 'HEAD' ? undefined : indexBuf);
      }
      const ext = path.extname(full).toLowerCase();
      const buf = fs.readFileSync(full);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': buf.length, 'Cache-Control': ext === '.png' ? 'public, max-age=86400' : 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : buf);
    }

    if (!isAuthed(req)) return sendJson(res, 401, { ok: false, error: 'Unauthorized' });

    // Protected avatars
    if (req.method === 'GET' && p.startsWith('/avatars/')) {
      const fname = path.basename(decodeURIComponent(p.slice(9)));
      const full = path.join(AVATARS_DIR, fname);
      if (!full.startsWith(AVATARS_DIR) || !fs.existsSync(full)) return sendJson(res, 404, { error: 'Not found' });
      res.writeHead(200, { 'Content-Type': MIME[path.extname(full).toLowerCase()] || 'image/png', 'Cache-Control': 'private, max-age=3600' });
      return res.end(fs.readFileSync(full));
    }

    // Status & diagnostics
    if (req.method === 'GET' && p === '/api/status') {
      const settings = getSettings();
      const llm = await getLlmStatus(settings);
      const embedBase = getEmbedBase(settings);
      let embedOnline = false;
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2000);
        const r = await fetch(`${embedBase}/health`, { signal: ctrl.signal });
        clearTimeout(t);
        embedOnline = r.ok;
      } catch {
        try {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 2000);
          const r = await fetch(`${embedBase}/v1/models`, { signal: ctrl.signal });
          clearTimeout(t);
          embedOnline = r.ok;
        } catch {}
      }
      return sendJson(res, 200, { llmOnline: llm.online, model: llm.model, llmBase: llm.base, embedBase, embedOnline, contextLimit: settings.context_limit, pqNative: Boolean(pqMlKemKeys), pqSuite: PQ_SUITE, pqRequired: PQ_REQUIRE });
    }

    // Settings
    if (p === '/api/settings' && req.method === 'GET') {
      return sendJson(res, 200, { ...getSettings(), defaultExtractionPrompt: DEFAULT_EXTRACTION_PROMPT, ...nsfwSettingsMeta() });
    }
    if (p === '/api/settings' && req.method === 'PUT') {
      return sendJson(res, 200, { ...saveSettings(JSON.parse(await readBody(req) || '{}')), defaultExtractionPrompt: DEFAULT_EXTRACTION_PROMPT, ...nsfwSettingsMeta() });
    }

    // Characters list, create blank, import, generate from notes
    if (p === '/api/characters' && req.method === 'GET') return sendJson(res, 200, { characters: listCharacters() });

    if (p === '/api/characters' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req) || '{}');
      const name = String(body.name || '').trim();
      if (!name) return sendJson(res, 400, { error: 'Character name is required' });
      const baseId = safeId(name);
      let id = baseId, n = 2;
      while (fs.existsSync(path.join(CHARS_DIR, `${id}.json`))) id = `${baseId}-${n++}`;
      const tags = Array.isArray(body.tags)
        ? body.tags.map((t) => String(t).trim()).filter(Boolean)
        : String(body.tags || '').split(',').map((t) => t.trim()).filter(Boolean);
      const charObj = {
        id, name,
        intro: String(body.intro || '').trim(),
        tags,
        description: normalizePlaceholders(body.description || ''),
        personality: normalizePlaceholders(body.personality || ''),
        scenario: normalizePlaceholders(body.scenario || ''),
        first_mes: normalizePlaceholders(body.first_mes || ''),
        alternate_greetings: [],
        mes_example: normalizePlaceholders(body.mes_example || ''),
        system_prompt: normalizePlaceholders(body.system_prompt || ''),
        post_history_instructions: normalizePlaceholders(body.post_history_instructions || ''),
        creator_notes: String(body.intro || '').trim(),
        talkativeness: 0.55,
        avatarFile: null,
        lorebook: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      if (body.avatarDataUrl && String(body.avatarDataUrl).includes('base64,')) {
        const buf = Buffer.from(String(body.avatarDataUrl).split('base64,')[1], 'base64');
        fs.writeFileSync(path.join(AVATARS_DIR, `${id}.png`), buf);
        charObj.avatarFile = `${id}.png`;
      }
      writeJson(path.join(CHARS_DIR, `${id}.json`), charObj);
      loadChatDoc(charObj);
      return sendJson(res, 200, { ok: true, character: { ...charObj, avatarUrl: charObj.avatarFile ? `/avatars/${encodeURIComponent(charObj.avatarFile)}` : null } });
    }

    if (p === '/api/characters/import-png' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req) || '{}');
      const dataUrl = String(body.dataUrl || '');
      const filename = String(body.filename || 'character');
      let charObj = null, avatarBuf = null;
      if (dataUrl.includes('base64,')) {
        const buf = Buffer.from(dataUrl.split('base64,')[1], 'base64');
        if (buf.subarray(0, 8).equals(PNG_SIG)) {
          const raw = extractCardFromPng(buf);
          if (!raw) return sendJson(res, 400, { error: 'No V2/V3 character metadata found in PNG' });
          charObj = normalizeImportedCard(raw, path.basename(filename, '.png'));
          avatarBuf = buf;
        } else {
          charObj = normalizeImportedCard(JSON.parse(buf.toString('utf8')), path.basename(filename, '.json'));
        }
      } else if (body.cardJson) {
        charObj = normalizeImportedCard(body.cardJson, path.basename(filename, '.json'));
      } else return sendJson(res, 400, { error: 'Missing file data' });
      let id = charObj.id, n = 2;
      while (fs.existsSync(path.join(CHARS_DIR, `${id}.json`))) id = `${charObj.id}-${n++}`;
      charObj.id = id;
      if (avatarBuf) { fs.writeFileSync(path.join(AVATARS_DIR, `${id}.png`), avatarBuf); charObj.avatarFile = `${id}.png`; }
      writeJson(path.join(CHARS_DIR, `${id}.json`), charObj);
      loadChatDoc(charObj);
      return sendJson(res, 200, { ok: true, character: charObj });
    }

    if (p === '/api/characters/from-miraimind' && req.method === 'POST') {
      const { charObj } = await generateFromMiraiMind(JSON.parse(await readBody(req) || '{}'));
      return sendJson(res, 200, { ok: true, character: charObj });
    }

    // Single character CRUD
    const charMatch = p.match(/^\/api\/characters\/([^/]+)$/);
    if (charMatch) {
      const cid = safeId(decodeURIComponent(charMatch[1]));
      const cPath = path.join(CHARS_DIR, `${cid}.json`);
      if (!fs.existsSync(cPath)) return sendJson(res, 404, { error: 'Character not found' });
      if (req.method === 'GET') {
        const c = readJson(cPath);
        return sendJson(res, 200, { ...c, avatarUrl: c.avatarFile ? `/avatars/${encodeURIComponent(c.avatarFile)}` : null });
      }
      if (req.method === 'PUT') {
        const cur = readJson(cPath);
        const body = JSON.parse(await readBody(req) || '{}');
        const next = {
          ...cur,
          name: String(body.name ?? cur.name).trim() || cur.name,
          intro: String(body.intro ?? cur.intro ?? ''),
          tags: Array.isArray(body.tags) ? body.tags : cur.tags,
          description: String(body.description ?? cur.description),
          personality: String(body.personality ?? cur.personality),
          scenario: String(body.scenario ?? cur.scenario),
          first_mes: String(body.first_mes ?? cur.first_mes),
          mes_example: String(body.mes_example ?? cur.mes_example),
          system_prompt: String(body.system_prompt ?? cur.system_prompt),
          post_history_instructions: String(body.post_history_instructions ?? cur.post_history_instructions),
          lorebook: Array.isArray(body.lorebook) ? body.lorebook : cur.lorebook,
          updatedAt: new Date().toISOString(),
        };
        writeJson(cPath, next);
        return sendJson(res, 200, { ok: true, character: { ...next, avatarUrl: next.avatarFile ? `/avatars/${encodeURIComponent(next.avatarFile)}` : null } });
      }
      if (req.method === 'DELETE') {
        const cur = readJson(cPath);
        fs.unlinkSync(cPath);
        if (cur?.avatarFile && fs.existsSync(path.join(AVATARS_DIR, cur.avatarFile))) fs.unlinkSync(path.join(AVATARS_DIR, cur.avatarFile));
        if (fs.existsSync(path.join(CHATS_DIR, `${cid}.json`))) fs.unlinkSync(path.join(CHATS_DIR, `${cid}.json`));
        if (fs.existsSync(path.join(MEM_DIR, `${cid}.json`))) fs.unlinkSync(path.join(MEM_DIR, `${cid}.json`));
        return sendJson(res, 200, { ok: true });
      }
    }

    const expMatch = p.match(/^\/api\/characters\/([^/]+)\/export-png$/);
    if (expMatch && req.method === 'GET') {
      const cid = safeId(decodeURIComponent(expMatch[1]));
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c || !c.avatarFile || !fs.existsSync(path.join(AVATARS_DIR, c.avatarFile))) return sendJson(res, 404, { error: 'Not found' });
      const out = embedCardInPng(fs.readFileSync(path.join(AVATARS_DIR, c.avatarFile)), c);
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Disposition': `attachment; filename="${c.name.replace(/[^a-zA-Z0-9 _-]/g, '') || cid}.png"` });
      return res.end(out);
    }

    // Chat & Threads routes
    const chatMatch = p.match(/^\/api\/chats\/([^/]+)$/);
    if (chatMatch && req.method === 'GET') {
      const cid = safeId(decodeURIComponent(chatMatch[1]));
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const doc = loadChatDoc(c);
      return sendJson(res, 200, threadView(doc, getActiveThread(doc)));
    }

    const threadsMatch = p.match(/^\/api\/chats\/([^/]+)\/threads$/);
    if (threadsMatch) {
      const cid = safeId(decodeURIComponent(threadsMatch[1]));
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const doc = loadChatDoc(c);
      if (req.method === 'GET') {
        return sendJson(res, 200, { activeThreadId: doc.activeThreadId, threads: doc.threads.map((t) => ({ id: t.id, title: t.title, messageCount: t.messages.length, updatedAt: t.updatedAt })) });
      }
      if (req.method === 'POST') {
        const body = JSON.parse(await readBody(req) || '{}');
        const label = String(body.title || `Chat ${doc.threads.length + 1}`).trim().slice(0, 60);
        const t = body.blank ? makeNewThread(c, label, []) : makeNewThread(c, label);
        doc.threads.push(t);
        doc.activeThreadId = t.id;
        saveChatDoc(doc);
        return sendJson(res, 200, threadView(doc, t));
      }
    }

    const threadSelectMatch = p.match(/^\/api\/chats\/([^/]+)\/threads\/([^/]+)\/select$/);
    if (threadSelectMatch && req.method === 'POST') {
      const cid = safeId(decodeURIComponent(threadSelectMatch[1]));
      const tid = decodeURIComponent(threadSelectMatch[2]);
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const doc = loadChatDoc(c);
      const t = doc.threads.find((x) => x.id === tid);
      if (!t) return sendJson(res, 404, { error: 'Thread not found' });
      doc.activeThreadId = t.id;
      saveChatDoc(doc);
      return sendJson(res, 200, threadView(doc, t));
    }

    const threadDelMatch = p.match(/^\/api\/chats\/([^/]+)\/threads\/([^/]+)$/);
    if (threadDelMatch && req.method === 'PUT') {
      const cid = safeId(decodeURIComponent(threadDelMatch[1]));
      const tid = decodeURIComponent(threadDelMatch[2]);
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const body = JSON.parse(await readBody(req) || '{}');
      const doc = loadChatDoc(c);
      const t = doc.threads.find((x) => x.id === tid);
      if (!t) return sendJson(res, 404, { error: 'Thread not found' });
      const nextTitle = String(body.title || '').trim().slice(0, 60);
      if (!nextTitle) return sendJson(res, 400, { error: 'Title required' });
      t.title = nextTitle;
      t.updatedAt = new Date().toISOString();
      saveChatDoc(doc);
      return sendJson(res, 200, threadView(doc, getActiveThread(doc)));
    }
    if (threadDelMatch && req.method === 'DELETE') {
      const cid = safeId(decodeURIComponent(threadDelMatch[1]));
      const tid = decodeURIComponent(threadDelMatch[2]);
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const doc = loadChatDoc(c);
      if (doc.threads.length <= 1) return sendJson(res, 400, { error: 'Cannot delete the only chat thread' });
      doc.threads = doc.threads.filter((x) => x.id !== tid);
      if (doc.activeThreadId === tid) doc.activeThreadId = doc.threads[0].id;
      saveChatDoc(doc);
      return sendJson(res, 200, threadView(doc, getActiveThread(doc)));
    }

    // Story Recap ("Previously on...")
    const recapMatch = p.match(/^\/api\/chats\/([^/]+)\/recap$/);
    if (recapMatch && req.method === 'POST') {
      const cid = safeId(decodeURIComponent(recapMatch[1]));
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const doc = loadChatDoc(c);
      const cur = getActiveThread(doc);
      const settings = getSettings();
      const transcript = cur.messages.slice(-24).map((m) => `${m.role === 'user' ? settings.userName : c.name}: ${stripThoughts(m.content)}`).join('\n\n');
      const { content } = await callLlmJson([
        { role: 'system', content: `Summarize this roleplay thread so the user can pick up seamlessly. Output ONLY raw JSON:\n{"summary":"2-3 crisp sentences","beats":["key event 1","key event 2","key event 3"],"hooks":["open thread or unresolved tension"]}` },
        { role: 'user', content: `Character: ${c.name}\nBranch: ${cur.title}\n\nTranscript:\n${transcript}` },
      ], { temperature: 0.3, max_tokens: 500 });
      let parsed;
      try { parsed = extractJsonObject(content || '{}'); } catch { parsed = { summary: stripThoughts(content).slice(0, 320), beats: [], hooks: [] }; }
      cur.recap = {
        summary: String(parsed.summary || '').trim(),
        beats: (Array.isArray(parsed.beats) ? parsed.beats : []).map((x) => String(x || '').trim()).filter(Boolean).slice(0, 5),
        hooks: (Array.isArray(parsed.hooks) ? parsed.hooks : []).map((x) => String(x || '').trim()).filter(Boolean).slice(0, 4),
        messageCount: cur.messages.length,
        ts: new Date().toISOString(),
      };
      saveChatDoc(doc);
      return sendJson(res, 200, { ok: true, recap: cur.recap });
    }

    // Export current chat transcript as Markdown
    const expMdMatch = p.match(/^\/api\/chats\/([^/]+)\/export-md$/);
    if (expMdMatch && req.method === 'GET') {
      const cid = safeId(decodeURIComponent(expMdMatch[1]));
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const doc = loadChatDoc(c);
      const cur = getActiveThread(doc);
      const settings = getSettings();
      const lines = [`# ${c.name} — ${cur.title}`, `Exported: ${new Date().toISOString()}`, ''];
      for (const m of cur.messages) {
        const who = m.role === 'user' ? (settings.userName || 'You') : c.name;
        lines.push(`## ${who}${m.starred ? ' (Starred)' : ''}`, '', applyPlaceholders(stripThoughts(m.content), c.name, settings.userName || 'You'), '');
        if (m.innerThought?.thought) {
          lines.push(`> *Inner thought (${m.innerThought.feeling || ''}):* ${m.innerThought.thought}`, '');
        }
      }
      const md = lines.join('\n');
      if (res.__pq) {
        return sendJson(res, 200, { filename: `${cid}-${safeId(cur.title)}.md`, markdown: md });
      }
      res.writeHead(200, {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename="${cid}-${safeId(cur.title)}.md"`,
        'Cache-Control': 'no-store',
      });
      return res.end(md);
    }

    // Unified Search across chat branches, starred, memories, lorebook, and world phone
    const searchMatch = p.match(/^\/api\/search\/([^/]+)$/);
    if (searchMatch && req.method === 'GET') {
      const cid = safeId(decodeURIComponent(searchMatch[1]));
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
      const scope = String(url.searchParams.get('scope') || 'all').toLowerCase();
      const results = [];
      const doc = loadChatDoc(c);
      if (scope === 'all' || scope === 'chat' || scope === 'starred') {
        for (const t of doc.threads) {
          for (const m of t.messages) {
            if (scope === 'starred' && !m.starred) continue;
            const clean = stripThoughts(m.content);
            const hay = clean.toLowerCase();
            if (!q && scope !== 'starred') continue;
            if (q && !hay.includes(q)) continue;
            const idx = q ? hay.indexOf(q) : 0;
            const start = Math.max(0, idx - 50);
            const snippet = clean.slice(start, start + 140).replace(/\s+/g, ' ');
            results.push({
              kind: 'chat',
              threadId: t.id,
              threadTitle: t.title,
              messageId: m.id,
              role: m.role,
              starred: Boolean(m.starred),
              snippet: (start > 0 ? '…' : '') + snippet + (start + 140 < clean.length ? '…' : ''),
            });
            if (results.length >= 40) break;
          }
          if (results.length >= 40) break;
        }
      }
      if ((scope === 'all' || scope === 'memories') && q) {
        const mem = getMemoryStore(cid);
        for (const m of mem.memories || []) {
          if (`${m.topic} ${m.fact}`.toLowerCase().includes(q)) {
            results.push({ kind: 'memory', id: m.id, topic: m.topic, snippet: m.fact, pinned: Boolean(m.pinned) });
          }
        }
        for (const e of c.lorebook || []) {
          if (`${e.title} ${(e.keywords || []).join(' ')} ${e.content}`.toLowerCase().includes(q)) {
            results.push({ kind: 'lore', id: e.id, title: e.title, snippet: e.content.slice(0, 140) });
          }
        }
      }
      if ((scope === 'all' || scope === 'world') && q) {
        const world = getWorldStore(c);
        for (const post of world.posts || []) {
          if (`${post.author} ${post.handle} ${post.body}`.toLowerCase().includes(q)) {
            results.push({ kind: 'world_post', id: post.id, author: post.author, snippet: post.body.slice(0, 140) });
          }
        }
        for (const th of world.threads || []) {
          const hit = (th.messages || []).find((m) => m.text.toLowerCase().includes(q));
          if (hit || th.contact.toLowerCase().includes(q)) {
            results.push({ kind: 'world_text', id: th.id, author: th.contact, snippet: (hit?.text || '').slice(0, 140) });
          }
        }
      }
      return sendJson(res, 200, { ok: true, q, scope, results: results.slice(0, 60) });
    }

    const forkMatch = p.match(/^\/api\/chats\/([^/]+)\/fork$/);
    if (forkMatch && req.method === 'POST') {
      const cid = safeId(decodeURIComponent(forkMatch[1]));
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const body = JSON.parse(await readBody(req) || '{}');
      const doc = loadChatDoc(c);
      const cur = getActiveThread(doc);
      const idx = cur.messages.findIndex((m) => m.id === body.messageId);
      const slice = idx >= 0 ? cur.messages.slice(0, idx + 1) : cur.messages;
      const cloned = JSON.parse(JSON.stringify(slice));
      const t = makeNewThread(c, String(body.title || `Fork ${doc.threads.length + 1}`).trim(), cloned);
      t.stickyLore = { ...(cur.stickyLore || {}) };
      doc.threads.push(t);
      doc.activeThreadId = t.id;
      saveChatDoc(doc);
      return sendJson(res, 200, threadView(doc, t));
    }

    const resetMatch = p.match(/^\/api\/chats\/([^/]+)\/reset$/);
    if (resetMatch && req.method === 'POST') {
      const cid = safeId(decodeURIComponent(resetMatch[1]));
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const doc = loadChatDoc(c);
      const cur = getActiveThread(doc);
      const fresh = makeNewThread(c, cur.title);
      cur.messages = fresh.messages;
      cur.stickyLore = {};
      cur.lastExtractedCount = 0;
      cur.updatedAt = new Date().toISOString();
      saveChatDoc(doc);
      return sendJson(res, 200, threadView(doc, cur));
    }

    // Message Edit / Delete / Swipe
    const msgMatch = p.match(/^\/api\/chats\/([^/]+)\/messages\/([^/]+)$/);
    if (msgMatch) {
      const cid = safeId(decodeURIComponent(msgMatch[1]));
      const mid = decodeURIComponent(msgMatch[2]);
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const doc = loadChatDoc(c);
      const thread = getActiveThread(doc);
      const idx = thread.messages.findIndex((m) => m.id === mid);
      if (idx < 0) return sendJson(res, 404, { error: 'Message not found' });
      if (req.method === 'PUT') {
        const body = JSON.parse(await readBody(req) || '{}');
        if (typeof body.swipeIndex === 'number' && Array.isArray(thread.messages[idx].swipes)) {
          const sw = thread.messages[idx].swipes;
          const nextIdx = Math.max(0, Math.min(sw.length - 1, body.swipeIndex));
          thread.messages[idx].swipeIndex = nextIdx;
          thread.messages[idx].content = sw[nextIdx];
        } else if (typeof body.content === 'string') {
          thread.messages[idx].content = body.content;
          if (Array.isArray(thread.messages[idx].swipes)) thread.messages[idx].swipes[thread.messages[idx].swipeIndex || 0] = body.content;
        }
        if (typeof body.starred === 'boolean') {
          thread.messages[idx].starred = body.starred;
        }
        thread.updatedAt = new Date().toISOString();
        saveChatDoc(doc);
        return sendJson(res, 200, { ok: true, message: thread.messages[idx] });
      }
      if (req.method === 'DELETE') {
        thread.messages.splice(idx, 1);
        thread.updatedAt = new Date().toISOString();
        saveChatDoc(doc);
        return sendJson(res, 200, { ok: true });
      }
    }

    // Prompt Inspector ("Syringe Viewer")
    const inspMatch = p.match(/^\/api\/chats\/([^/]+)\/inspect-prompt$/);
    if (inspMatch && req.method === 'GET') {
      const cid = safeId(decodeURIComponent(inspMatch[1]));
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const doc = loadChatDoc(c);
      const thread = getActiveThread(doc);
      const settings = getSettings();
      const promptData = await buildPromptPayload(c, thread, settings, true);
      return sendJson(res, 200, {
        layers: promptData.layers,
        activeLore: promptData.activeLoreDetails,
        recalledMemories: promptData.recalled,
        sceneState: getMemoryStore(cid).scene_state,
        affinity: getMemoryStore(cid).affinity,
        authorsNote: settings.authorsNote || '',
        authorsNoteDepth: settings.authorsNoteDepth ?? 2,
        nsfw: {
          enabled: settings.nsfwEnabled,
          level: settings.nsfwLevel,
          type: settings.nsfwType,
          custom: settings.nsfwCustom,
          directive: promptData.nsfwDirective,
        },
        systemPreview: (promptData.messages[0]?.content || '').slice(0, 1200),
      });
    }

    // Inner Thought (situational + unmentioned off-screen context)
    const thoughtMatch = p.match(/^\/api\/chats\/([^/]+)\/inner-thought$/);
    if (thoughtMatch && req.method === 'POST') {
      const cid = safeId(decodeURIComponent(thoughtMatch[1]));
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const doc = loadChatDoc(c);
      const thread = getActiveThread(doc);
      const settings = getSettings();
      const memStore = getMemoryStore(cid);
      const recent = thread.messages.slice(-10).map((m) => `${m.role === 'user' ? settings.userName : c.name}: ${stripThoughts(m.content)}`).join('\n\n');
      const aff = memStore.affinity || {};
      const ss = memStore.scene_state || {};
      const ssLine = [ss.location && `Location: ${ss.location}`, ss.time && `Time: ${ss.time}`, ss.mood && `Mood: ${ss.mood}`, ss.present && `Present: ${ss.present}`].filter(Boolean).join(' | ');
      const memLines = (memStore.memories || []).slice(-6).map((m) => `- (${m.topic}) ${m.fact}`).join('\n');
      const resolve = (t) => applyPlaceholders(t, c.name, settings.userName);
      const nsfwHint = settings.nsfwEnabled ? `\n${buildNsfwDirective(settings, resolve)}` : '';
      const { content } = await callLlmJson([
        { role: 'system', content: `You are ${c.name}. Generate a fresh private inner thought RIGHT NOW reflecting the current situation AND things going on in ${c.name}'s head that were NOT mentioned in the chat (off-screen worries, subtle observations, hidden motives, past context, or what they noticed without bringing up).${nsfwHint}\nOutput ONLY raw JSON:\n{"feeling":"1-3 words","thought":"2-3 first-person sentences reacting to the current moment","unspoken":"1-2 first-person sentences about context, worries, or observations NOT mentioned in the chat","impulse":"1 short sentence of what they want to do next"}` },
        { role: 'user', content: `Character: ${c.name}\nProfile: ${resolve(c.personality || c.description.slice(0, 700))}\nBond: ${aff.score ?? 20}/100 (${aff.stage || 'Guarded'})${ssLine ? `\nScene: ${ssLine}` : ''}${memLines ? `\nKnown memories:\n${memLines}` : ''}\n\nRecent chat:\n${recent}` },
      ], { temperature: 0.82, min_p: 0.05, max_tokens: 460 });
      let parsed;
      try { parsed = extractJsonObject(content); } catch { parsed = { feeling: 'Quiet', thought: stripThoughts(content).slice(0, 320), unspoken: '', impulse: '' }; }
      const thoughtObj = {
        feeling: String(parsed.feeling || 'Guarded').trim(),
        thought: String(parsed.thought || '').trim(),
        unspoken: String(parsed.unspoken || '').trim(),
        impulse: String(parsed.impulse || '').trim(),
        ts: new Date().toISOString(),
      };
      const lastAssist = [...thread.messages].reverse().find((m) => m.role === 'assistant');
      if (lastAssist) {
        lastAssist.innerThought = thoughtObj;
        saveChatDoc(doc);
      }
      return sendJson(res, 200, { ok: true, messageId: lastAssist?.id || null, innerThought: thoughtObj });
    }

    // MiraiMind Feature: Reply Suggestions (lightbulb button)
    const sugMatch = p.match(/^\/api\/chats\/([^/]+)\/suggest-replies$/);
    if (sugMatch && req.method === 'POST') {
      const cid = safeId(decodeURIComponent(sugMatch[1]));
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const doc = loadChatDoc(c);
      const thread = getActiveThread(doc);
      const settings = getSettings();
      const recent = thread.messages.slice(-6).map((m) => `${m.role === 'user' ? settings.userName : c.name}: ${stripThoughts(m.content)}`).join('\n\n');
      const resolve = (t) => applyPlaceholders(t, c.name, settings.userName);
      const nsfwHint = settings.nsfwEnabled ? `\nMatch this active tone: ${buildNsfwDirective(settings, resolve).replace(/\n/g, ' ')}` : '';
      const { content } = await callLlmJson([
        { role: 'system', content: `Suggest 3 distinct, natural in-character next replies that ${settings.userName} could send to ${c.name} right now (1-2 sentences each, optionally mixing brief *action* and "speech").${nsfwHint}\nOutput ONLY raw JSON:\n{"suggestions":[{"label":"Bold","text":"..."},{"label":"Playful","text":"..."},{"label":"Guarded","text":"..."}]}` },
        { role: 'user', content: `Recent scene:\n${recent}` },
      ], { temperature: 0.85, min_p: 0.05, max_tokens: 420 });
      let parsed;
      try { parsed = extractJsonObject(content || '{}'); } catch { parsed = { suggestions: [] }; }
      let suggestions = (Array.isArray(parsed.suggestions) ? parsed.suggestions : []).slice(0, 3).map((s) => ({
        label: String(s.label || 'Reply').trim(),
        text: String(s.text || '').trim(),
      })).filter((s) => s.text);
      if (!suggestions.length) {
        const lines = stripThoughts(content).split(/\n+/).map((l) => l.replace(/^[-*\d.)\s"]+/, '').replace(/"+$/, '').trim()).filter((l) => l.length > 6).slice(0, 3);
        suggestions = lines.map((text, i) => ({ label: ['Bold', 'Playful', 'Guarded'][i] || 'Reply', text }));
      }
      return sendJson(res, 200, { ok: true, suggestions });
    }

    // MiraiMind Feature: Generate World Info Lore from Chat
    const genLoreMatch = p.match(/^\/api\/chats\/([^/]+)\/generate-lore$/);
    if (genLoreMatch && req.method === 'POST') {
      const cid = safeId(decodeURIComponent(genLoreMatch[1]));
      const cPath = path.join(CHARS_DIR, `${cid}.json`);
      const c = readJson(cPath, null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const doc = loadChatDoc(c);
      const thread = getActiveThread(doc);
      const settings = getSettings();
      const recent = thread.messages.slice(-16).map((m) => `${m.role === 'user' ? settings.userName : c.name}: ${stripThoughts(m.content)}`).join('\n\n');
      const existingTitles = (c.lorebook || []).map((e) => e.title).join(', ');
      const { content } = await callLlmJson([
        { role: 'system', content: `Extract 1 to 3 NEW permanent world lore entries (places, factions, recurring NPCs, rules, or significant objects) mentioned in the roleplay that are not already listed. Output ONLY raw JSON:\n{"entries":[{"title":"","keywords":["kw1","kw2"],"content":"2 concise factual sentences","constant":false}]}` },
        { role: 'user', content: `Existing lore titles: ${existingTitles || '(none)'}\n\nRecent transcript:\n${recent}` },
      ], { temperature: 0.3, max_tokens: 700 });
      const parsed = extractJsonObject(content || '{}');
      const added = [];
      c.lorebook = c.lorebook || [];
      for (const e of (Array.isArray(parsed.entries) ? parsed.entries : []).slice(0, 3)) {
        const title = String(e.title || '').trim();
        const txt = String(e.content || '').trim();
        if (!title || !txt) continue;
        if (c.lorebook.some((old) => old.title.toLowerCase() === title.toLowerCase())) continue;
        const entry = {
          id: `lore-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          title,
          keywords: Array.isArray(e.keywords) ? e.keywords.map((k) => String(k).trim()).filter(Boolean) : [title],
          content: txt, constant: Boolean(e.constant), sticky: 6, enabled: true,
        };
        c.lorebook.push(entry);
        added.push(entry);
      }
      c.updatedAt = new Date().toISOString();
      writeJson(cPath, c);
      return sendJson(res, 200, { ok: true, added, lorebook: c.lorebook });
    }

    // Send / Regenerate / Continue (SSE streaming)
    const sendMatch = p.match(/^\/api\/chats\/([^/]+)\/send$/);
    if (sendMatch && req.method === 'POST') {
      const cid = safeId(decodeURIComponent(sendMatch[1]));
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const body = JSON.parse(await readBody(req) || '{}');
      const mode = body.mode || 'send';
      const doc = loadChatDoc(c);
      const thread = getActiveThread(doc);
      const settings = getSettings();

      const llm = await getLlmStatus();
      if (!llm.online) return sendJson(res, 503, { error: `LLM endpoint offline at ${llm.base}. Check Settings → Model or start your backend.` });

      let targetMsg = null, userMsgSaved = null;
      if (mode === 'send') {
        const text = String(body.content || '').trim();
        if (!text) return sendJson(res, 400, { error: 'Empty message' });
        userMsgSaved = { id: `m-${Date.now().toString(36)}-u`, role: 'user', content: text, ts: new Date().toISOString() };
        thread.messages.push(userMsgSaved);
        if (thread.messages.length === 2 && thread.title === 'Main chat') {
          thread.title = text.replace(/\*/g, '').slice(0, 28) || 'Main chat';
        }
        saveChatDoc(doc);
      } else if (mode === 'regenerate') {
        const last = thread.messages[thread.messages.length - 1];
        if (!last || last.role !== 'assistant') return sendJson(res, 400, { error: 'Nothing to regenerate' });
        targetMsg = last;
        thread.messages.pop();
      } else if (mode === 'continue') {
        const last = thread.messages[thread.messages.length - 1];
        if (!last || last.role !== 'assistant') return sendJson(res, 400, { error: 'Nothing to continue' });
        targetMsg = last;
      }

      const directorNote = String(body.directorNote || '').trim().slice(0, 300);
      const promptData = await buildPromptPayload(c, thread, settings, false, directorNote);
      if (mode === 'continue') {
        promptData.messages.push({ role: 'user', content: `[Continue ${c.name}'s last reply naturally with the next beat — do not repeat previous lines or speak for ${settings.userName}.]` });
      }

      const pqCtx = res.__pq;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        ...(pqCtx ? { 'X-Parlor-PQ-Encrypted': '1' } : {}),
      });
      const emit = (event, data) => {
        if (pqCtx) {
          const env = pqEncrypt(pqCtx.session.key, Buffer.from(JSON.stringify({ event, data }), 'utf8'), `sse|${pqCtx.path}`);
          res.write(`event: pq\ndata: ${JSON.stringify(env)}\n\n`);
        } else {
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        }
      };
      emit('meta', { userMessage: userMsgSaved, layers: promptData.layers, recalled: promptData.recalled, activeLoreCount: promptData.activeLoreCount, estimatedTokens: promptData.estimatedTokens });

      const llmAbort = new AbortController();
      res.on('close', () => { if (!res.writableEnded) llmAbort.abort(); });

      const llmRes = await fetch(`${llm.base}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...llm.headers },
        signal: llmAbort.signal,
        body: JSON.stringify({
          model: llm.model,
          messages: promptData.messages,
          temperature: settings.temperature,
          top_p: settings.top_p,
          top_k: settings.top_k,
          min_p: settings.min_p,
          repeat_penalty: settings.repetition_penalty,
          max_tokens: settings.max_tokens,
          stop: [`\n${settings.userName}:`],
          stream: true,
        }),
      });
      if (!llmRes.ok || !llmRes.body) { emit('error', { error: `LLM HTTP ${llmRes.status}` }); return res.end(); }

      let rawFull = '', lastVisible = '', timings = null, buf = '';
      const decoder = new TextDecoder();
      for await (const chunk of llmRes.body) {
        buf += decoder.decode(chunk, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            const j = JSON.parse(payload);
            if (j.timings) timings = j.timings;
            const delta = j.choices?.[0]?.delta?.content;
            if (typeof delta === 'string') {
              rawFull += delta;
              let vis = rawFull.replace(/<\|channel>thought[\s\S]*?<channel\|>/gi, '').replace(/<think>[\s\S]*?<\/think>/gi, '');
              const openIdx = vis.search(/<\|channel>thought|<think>/i);
              if (openIdx >= 0) vis = vis.slice(0, openIdx);
              if (vis !== lastVisible) { lastVisible = vis; emit('token', { content: vis.trimStart() }); }
            }
          } catch {}
        }
      }

      const { visible: finalVisible, reasoning } = splitThoughts(rawFull);
      let savedMsg;
      const metaObj = timings ? { tps: Number((timings.predicted_per_second || 0).toFixed(1)), tokens: timings.predicted_n || 0 } : null;
      if (mode === 'regenerate' && targetMsg) {
        const swipes = Array.isArray(targetMsg.swipes) ? [...targetMsg.swipes, finalVisible] : [targetMsg.content, finalVisible];
        savedMsg = { ...targetMsg, content: finalVisible, reasoning: reasoning || undefined, swipes, swipeIndex: swipes.length - 1, meta: metaObj };
        thread.messages.push(savedMsg);
      } else if (mode === 'continue' && targetMsg) {
        const merged = `${targetMsg.content.trimEnd()}\n\n${finalVisible}`;
        targetMsg.content = merged;
        if (reasoning) targetMsg.reasoning = reasoning;
        if (Array.isArray(targetMsg.swipes)) targetMsg.swipes[targetMsg.swipeIndex || 0] = merged;
        targetMsg.meta = metaObj || targetMsg.meta;
        savedMsg = targetMsg;
      } else {
        savedMsg = { id: `m-${Date.now().toString(36)}-a`, role: 'assistant', content: finalVisible, reasoning: reasoning || undefined, swipes: [finalVisible], swipeIndex: 0, meta: metaObj, ts: new Date().toISOString() };
        thread.messages.push(savedMsg);
      }
      thread.updatedAt = new Date().toISOString();
      saveChatDoc(doc);

      const needExtract = settings.memoryEnabled && ((thread.messages.length - (thread.lastExtractedCount || 0)) >= (settings.memoryInterval || 10));
      emit('done', {
        message: savedMsg,
        timings: timings ? { tps: Number((timings.predicted_per_second || 0).toFixed(1)), promptTokens: timings.prompt_n || 0, predictedTokens: timings.predicted_n || 0 } : null,
        autoExtract: needExtract,
      });
      res.end();

      if (needExtract) runMemoryExtraction(c, doc, thread).catch((err) => console.error('[Parlor] auto-memory:', err.message));
      return;
    }

    // Memory routes (Full CharMemory controls)
    const memSearchMatch = p.match(/^\/api\/memories\/([^/]+)\/search$/);
    if (memSearchMatch && req.method === 'POST') {
      const cid = safeId(decodeURIComponent(memSearchMatch[1]));
      const body = JSON.parse(await readBody(req) || '{}');
      const query = String(body.query || '').trim();
      const store = getMemoryStore(cid);
      const settings = getSettings();
      const qVec = query ? await embedText(query) : null;
      const results = (store.memories || []).map((m) => {
        let score = 0;
        if (qVec && Array.isArray(m.embedding)) score = cosine(qVec, m.embedding);
        else if (query) {
          const ql = query.toLowerCase();
          const words = `${m.topic} ${m.fact}`.toLowerCase().split(/\W+/).filter((w) => w.length > 2);
          score = Math.min(0.95, words.filter((w) => ql.includes(w)).length * 0.2);
        }
        return { id: m.id, topic: m.topic, fact: m.fact, importance: m.importance, pinned: Boolean(m.pinned), score: Number(score.toFixed(3)), passes: Boolean(m.pinned) || score >= (settings.recallThreshold ?? 0.18) };
      }).sort((a, b) => Number(b.passes) - Number(a.passes) || b.score - a.score);
      return sendJson(res, 200, { ok: true, usedEmbeddings: Boolean(qVec), threshold: settings.recallThreshold ?? 0.18, results });
    }

    const memAddMatch = p.match(/^\/api\/memories\/([^/]+)\/add$/);
    if (memAddMatch && req.method === 'POST') {
      const cid = safeId(decodeURIComponent(memAddMatch[1]));
      const body = JSON.parse(await readBody(req) || '{}');
      const fact = String(body.fact || '').trim();
      const topic = String(body.topic || 'Note').trim();
      if (!fact) return sendJson(res, 400, { error: 'Memory text required' });
      const store = getMemoryStore(cid);
      const embedding = await embedText(`${topic}: ${fact}`);
      store.memories.push({
        id: `mem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        topic, fact, importance: Math.max(1, Math.min(5, Number(body.importance) || 3)),
        pinned: Boolean(body.pinned), embedding, ts: new Date().toISOString(),
      });
      saveMemoryStore(cid, store);
      return sendJson(res, 200, { ok: true, ...sanitizeMemForClient(store) });
    }

    const memConsMatch = p.match(/^\/api\/memories\/([^/]+)\/consolidate$/);
    if (memConsMatch && req.method === 'POST') {
      const cid = safeId(decodeURIComponent(memConsMatch[1]));
      const store = getMemoryStore(cid);
      const pinned = store.memories.filter((m) => m.pinned);
      const unpinned = store.memories.filter((m) => !m.pinned);
      if (unpinned.length < 3) return sendJson(res, 200, { ok: true, ...sanitizeMemForClient(store), merged: 0 });
      const { content } = await callLlmJson([
        { role: 'system', content: `Merge duplicate or overlapping roleplay memories into fewer, sharper, non-redundant facts without losing key details. Output ONLY raw JSON:\n{"memories":[{"topic":"short tag","fact":"concise fact","importance":3}]}` },
        { role: 'user', content: JSON.stringify(unpinned.map(({ topic, fact, importance }) => ({ topic, fact, importance }))) },
      ], { temperature: 0.25, max_tokens: 1500 });
      const parsed = extractJsonObject(content || '{}');
      const mergedList = [];
      for (const m of (Array.isArray(parsed.memories) ? parsed.memories : [])) {
        const fact = String(m.fact || '').trim();
        const topic = String(m.topic || 'Event').trim();
        if (!fact) continue;
        const embedding = await embedText(`${topic}: ${fact}`);
        mergedList.push({ id: `mem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, topic, fact, importance: Math.max(1, Math.min(5, Number(m.importance) || 3)), pinned: false, embedding, ts: new Date().toISOString() });
      }
      store.memories = [...pinned, ...mergedList];
      saveMemoryStore(cid, store);
      return sendJson(res, 200, { ok: true, merged: Math.max(0, unpinned.length - mergedList.length), ...sanitizeMemForClient(store) });
    }

    const memMatch = p.match(/^\/api\/memories\/([^/]+)$/);
    if (memMatch) {
      const cid = safeId(decodeURIComponent(memMatch[1]));
      if (req.method === 'GET') return sendJson(res, 200, sanitizeMemForClient(getMemoryStore(cid)));
      if (req.method === 'PUT') {
        const body = JSON.parse(await readBody(req) || '{}');
        const store = getMemoryStore(cid);
        if (body.scene_state && typeof body.scene_state === 'object') store.scene_state = { ...store.scene_state, ...body.scene_state };
        if (body.affinity && typeof body.affinity === 'object') {
          const score = Math.max(0, Math.min(100, Number(body.affinity.score ?? store.affinity.score ?? 20)));
          store.affinity = { score, stage: String(body.affinity.stage ?? store.affinity.stage ?? stageForAffinity(score)).trim() || stageForAffinity(score), note: String(body.affinity.note ?? store.affinity.note ?? '').trim() };
        }
        saveMemoryStore(cid, store);
        return sendJson(res, 200, sanitizeMemForClient(store));
      }
    }

    const memItemMatch = p.match(/^\/api\/memories\/([^/]+)\/([^/]+)$/);
    if (memItemMatch) {
      const cid = safeId(decodeURIComponent(memItemMatch[1]));
      const mid = decodeURIComponent(memItemMatch[2]);
      const store = getMemoryStore(cid);
      const idx = store.memories.findIndex((m) => m.id === mid);
      if (idx < 0) return sendJson(res, 404, { error: 'Memory not found' });
      if (req.method === 'PUT') {
        const body = JSON.parse(await readBody(req) || '{}');
        const cur = store.memories[idx];
        const nextTopic = body.topic !== undefined ? String(body.topic).trim() : cur.topic;
        const nextFact = body.fact !== undefined ? String(body.fact).trim() : cur.fact;
        const reembed = nextTopic !== cur.topic || nextFact !== cur.fact;
        store.memories[idx] = {
          ...cur, topic: nextTopic, fact: nextFact,
          importance: body.importance !== undefined ? Math.max(1, Math.min(5, Number(body.importance) || 3)) : cur.importance,
          pinned: body.pinned !== undefined ? Boolean(body.pinned) : Boolean(cur.pinned),
          embedding: reembed ? await embedText(`${nextTopic}: ${nextFact}`) : cur.embedding,
        };
        saveMemoryStore(cid, store);
        return sendJson(res, 200, { ok: true, ...sanitizeMemForClient(store) });
      }
      if (req.method === 'DELETE') {
        store.memories.splice(idx, 1);
        saveMemoryStore(cid, store);
        return sendJson(res, 200, { ok: true });
      }
    }

    const extMatch = p.match(/^\/api\/chats\/([^/]+)\/extract-memory$/);
    if (extMatch && req.method === 'POST') {
      const cid = safeId(decodeURIComponent(extMatch[1]));
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const doc = loadChatDoc(c);
      const updated = await runMemoryExtraction(c, doc, getActiveThread(doc));
      return sendJson(res, 200, { ok: true, ...updated });
    }

    // World Phone API (In-universe Social Media Feed & Texting/DMs)
    const worldGetMatch = p.match(/^\/api\/world\/([^/]+)$/);
    if (worldGetMatch && req.method === 'GET') {
      const cid = safeId(decodeURIComponent(worldGetMatch[1]));
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      return sendJson(res, 200, getWorldStore(c));
    }

    const worldFeedGenMatch = p.match(/^\/api\/world\/([^/]+)\/generate-feed$/);
    if (worldFeedGenMatch && req.method === 'POST') {
      const cid = safeId(decodeURIComponent(worldFeedGenMatch[1]));
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const doc = loadChatDoc(c);
      const thread = getActiveThread(doc);
      const settings = getSettings();
      const mem = getMemoryStore(cid);
      const store = getWorldStore(c);
      const resolve = (t) => applyPlaceholders(t, c.name, settings.userName);
      const recent = thread.messages.slice(-8).map((m) => `${m.role === 'user' ? settings.userName : c.name}: ${stripThoughts(m.content)}`).join('\n\n');
      const loreTxt = (c.lorebook || []).slice(0, 6).map((e) => `- ${e.title}: ${resolve(e.content)}`).join('\n');
      const ss = mem.scene_state || {};
      const ssLine = [ss.location && `Location: ${ss.location}`, ss.time && `Time: ${ss.time}`, ss.mood && `Mood: ${ss.mood}`].filter(Boolean).join(' | ');
      const prevPosts = store.posts.slice(0, 4).map((x) => `${x.handle}: ${x.body}`).join('\n');
      const { content } = await callLlmJson([
        { role: 'system', content: `Generate 2 to 3 realistic in-universe social media posts (like a private timeline, microblog, or campus/station feed) from the world of ${c.name}. Mix posts by ${c.name} (${store.handle}) and/or side NPCs or background characters that fit the setting, reflecting off-screen life, rumors, or subtle reactions to recent events. Keep posts authentic, concise, and grounded—no hashtags spam, no breaking the fourth wall.\nOutput ONLY raw JSON:\n{"posts":[{"author":"Name","handle":"@handle","location":"Place","time":"2h ago","body":"Short post text","likes":12,"comments":[{"author":"NPC Name","text":"Short reply"}]}]}` },
        { role: 'user', content: `Character: ${c.name} (${store.handle})\nSetting/Intro: ${resolve(c.intro || c.scenario || c.description.slice(0, 500))}${loreTxt ? `\nWorld lore:\n${loreTxt}` : ''}${ssLine ? `\nCurrent scene: ${ssLine}` : ''}${prevPosts ? `\nRecent feed posts (avoid repeating):\n${prevPosts}` : ''}${recent ? `\nRecent chat:\n${recent}` : ''}` },
      ], { temperature: 0.78, min_p: 0.05, max_tokens: 900 });
      const parsed = extractJsonObject(content || '{}');
      const created = (Array.isArray(parsed.posts) ? parsed.posts : []).slice(0, 3).map((post) => ({
        id: `post-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        author: String(post.author || c.name).trim().slice(0, 40),
        handle: String(post.handle || store.handle).trim().slice(0, 30),
        location: String(post.location || '').trim().slice(0, 60),
        time: String(post.time || 'Just now').trim().slice(0, 24),
        body: String(post.body || '').trim().slice(0, 600),
        likes: Math.max(0, Math.round(Number(post.likes) || 0)),
        liked: false,
        comments: (Array.isArray(post.comments) ? post.comments : []).slice(0, 4).map((cm) => ({
          id: `cm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          author: String(cm.author || 'Reply').trim().slice(0, 40),
          text: String(cm.text || '').trim().slice(0, 280),
          isUser: false,
          ts: new Date().toISOString(),
        })).filter((cm) => cm.text),
        ts: new Date().toISOString(),
      })).filter((post) => post.body);
      store.posts = [...created, ...store.posts].slice(0, 30);
      saveWorldStore(cid, store);
      return sendJson(res, 200, store);
    }

    const worldLikeMatch = p.match(/^\/api\/world\/([^/]+)\/posts\/([^/]+)\/like$/);
    if (worldLikeMatch && req.method === 'POST') {
      const cid = safeId(decodeURIComponent(worldLikeMatch[1]));
      const postId = decodeURIComponent(worldLikeMatch[2]);
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const store = getWorldStore(c);
      const post = store.posts.find((x) => x.id === postId);
      if (!post) return sendJson(res, 404, { error: 'Post not found' });
      post.liked = !post.liked;
      post.likes = Math.max(0, (post.likes || 0) + (post.liked ? 1 : -1));
      saveWorldStore(cid, store);
      return sendJson(res, 200, store);
    }

    const worldCommentMatch = p.match(/^\/api\/world\/([^/]+)\/posts\/([^/]+)\/comment$/);
    if (worldCommentMatch && req.method === 'POST') {
      const cid = safeId(decodeURIComponent(worldCommentMatch[1]));
      const postId = decodeURIComponent(worldCommentMatch[2]);
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const body = JSON.parse(await readBody(req) || '{}');
      const text = String(body.text || '').trim().slice(0, 280);
      if (!text) return sendJson(res, 400, { error: 'Comment text required' });
      const settings = getSettings();
      const store = getWorldStore(c);
      const post = store.posts.find((x) => x.id === postId);
      if (!post) return sendJson(res, 404, { error: 'Post not found' });
      post.comments = post.comments || [];
      post.comments.push({ id: `cm-${Date.now().toString(36)}-u`, author: settings.userName || 'You', text, isUser: true, ts: new Date().toISOString() });
      if (body.reply !== false) {
        try {
          const { content } = await callLlmJson([
            { role: 'system', content: `Write ONE short, natural in-character social media reply (max 18 words) from ${post.author} (${post.handle}) to ${settings.userName}'s comment. Output ONLY raw JSON: {"text":"..."}` },
            { role: 'user', content: `Post by ${post.author}: ${post.body}\n${settings.userName} commented: ${text}` },
          ], { temperature: 0.75, max_tokens: 120 });
          const parsed = extractJsonObject(content || '{}');
          const rTxt = String(parsed.text || '').trim().slice(0, 240);
          if (rTxt) post.comments.push({ id: `cm-${Date.now().toString(36)}-a`, author: post.author, text: rTxt, isUser: false, ts: new Date().toISOString() });
        } catch {}
      }
      saveWorldStore(cid, store);
      return sendJson(res, 200, store);
    }

    const worldPostDelMatch = p.match(/^\/api\/world\/([^/]+)\/posts\/([^/]+)$/);
    if (worldPostDelMatch && req.method === 'DELETE') {
      const cid = safeId(decodeURIComponent(worldPostDelMatch[1]));
      const postId = decodeURIComponent(worldPostDelMatch[2]);
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const store = getWorldStore(c);
      store.posts = store.posts.filter((x) => x.id !== postId);
      saveWorldStore(cid, store);
      return sendJson(res, 200, store);
    }

    const worldTextGenMatch = p.match(/^\/api\/world\/([^/]+)\/generate-texts$/);
    if (worldTextGenMatch && req.method === 'POST') {
      const cid = safeId(decodeURIComponent(worldTextGenMatch[1]));
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const doc = loadChatDoc(c);
      const thread = getActiveThread(doc);
      const settings = getSettings();
      const mem = getMemoryStore(cid);
      const store = getWorldStore(c);
      const resolve = (t) => applyPlaceholders(t, c.name, settings.userName);
      const recent = thread.messages.slice(-8).map((m) => `${m.role === 'user' ? settings.userName : c.name}: ${stripThoughts(m.content)}`).join('\n\n');
      const loreTxt = (c.lorebook || []).slice(0, 6).map((e) => `- ${e.title}: ${resolve(e.content)}`).join('\n');
      const prevContacts = store.threads.slice(0, 4).map((x) => x.contact).join(', ');
      const { content } = await callLlmJson([
        { role: 'system', content: `Generate 1 to 2 realistic private text/DM message threads found on ${c.name}'s phone (conversations between ${c.name} and a friend, coworker, rival, sibling, or contact from their world—about off-screen plans, secrets, or reacting subtly to recent events). Keep messages snappy like real texting.\nOutput ONLY raw JSON:\n{"threads":[{"contact":"Contact Name","relation":"Friend/Coworker/Rival","messages":[{"from":"contact","text":"...","time":"14:12"},{"from":"char","text":"...","time":"14:14"}]}]}\nUse "from":"char" for ${c.name} and "from":"contact" for the other person.` },
        { role: 'user', content: `Character: ${c.name}\nProfile: ${resolve(c.personality || c.description.slice(0, 600))}${loreTxt ? `\nWorld lore:\n${loreTxt}` : ''}${prevContacts ? `\nExisting threads with: ${prevContacts}` : ''}${recent ? `\nRecent chat with ${settings.userName}:\n${recent}` : ''}` },
      ], { temperature: 0.78, min_p: 0.05, max_tokens: 900 });
      const parsed = extractJsonObject(content || '{}');
      const created = (Array.isArray(parsed.threads) ? parsed.threads : []).slice(0, 2).map((th) => ({
        id: `sms-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        contact: String(th.contact || 'Contact').trim().slice(0, 40),
        relation: String(th.relation || '').trim().slice(0, 28),
        messages: (Array.isArray(th.messages) ? th.messages : []).slice(0, 10).map((m) => ({
          from: m.from === 'char' ? 'char' : 'contact',
          text: String(m.text || '').trim().slice(0, 320),
          time: String(m.time || '').trim().slice(0, 16),
        })).filter((m) => m.text),
        ts: new Date().toISOString(),
      })).filter((th) => th.messages.length > 0);
      store.threads = [...created, ...store.threads].slice(0, 20);
      saveWorldStore(cid, store);
      return sendJson(res, 200, store);
    }

    const worldThreadDelMatch = p.match(/^\/api\/world\/([^/]+)\/threads\/([^/]+)$/);
    if (worldThreadDelMatch && req.method === 'DELETE') {
      const cid = safeId(decodeURIComponent(worldThreadDelMatch[1]));
      const tid = decodeURIComponent(worldThreadDelMatch[2]);
      const c = readJson(path.join(CHARS_DIR, `${cid}.json`), null);
      if (!c) return sendJson(res, 404, { error: 'Character not found' });
      const store = getWorldStore(c);
      store.threads = store.threads.filter((x) => x.id !== tid);
      saveWorldStore(cid, store);
      return sendJson(res, 200, store);
    }

    return sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    if (!res.headersSent) return sendJson(res, 500, { error: err?.message || String(err) });
    try { res.end(); } catch {}
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[Parlor] Listening on http://127.0.0.1:${PORT} (network: http://${HOST}:${PORT})`);
  console.log(`[Parlor] Data dir: ${DATA_DIR} | LLM: ${getLlmBase()} | Embed: ${getEmbedBase()}`);
});
