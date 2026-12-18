import { createHash, randomBytes, randomUUID, scrypt as nodeScrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs/promises';
import express from 'express';
import helmet from 'helmet';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import { fileTypeFromBuffer } from 'file-type';
import pg from 'pg';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteDir = path.join(__dirname, 'site');
const scrypt = promisify(nodeScrypt);
const PORT = Number(process.env.PORT || 10000);
const MEDIA_BUCKET = process.env.MEDIA_BUCKET || 'istam-media';
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  throw new Error('SESSION_SECRET must contain at least 32 characters.');
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5, idleTimeoutMillis: 30_000 });
const PgStore = connectPgSimple(session);
const sessionStore = new PgStore({
  pool,
  schemaName: 'public',
  tableName: 'sessions',
  createTableIfMissing: false,
  ttl: SESSION_TTL_MS / 1000,
  pruneSessionInterval: 15 * 60,
});

const storageReady = Boolean(
  process.env.AWS_ACCESS_KEY_ID &&
  process.env.AWS_SECRET_ACCESS_KEY &&
  process.env.AWS_ENDPOINT_URL_S3 &&
  process.env.AWS_REGION,
);
const s3 = storageReady
  ? new S3Client({
      endpoint: process.env.AWS_ENDPOINT_URL_S3,
      region: process.env.AWS_REGION,
      forcePathStyle: true,
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
      },
    })
  : null;

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      connectSrc: ["'self'"],
      fontSrc: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      imgSrc: ["'self'"],
      objectSrc: ["'none'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
    },
  },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
}));

// Keep free Render previews private to avoid exposing an unfinished build or
// consuming public bandwidth. Production leaves this optional key unset.
app.use((req, res, next) => {
  const previewKey = process.env.PREVIEW_ACCESS_KEY;
  if (!previewKey || req.path === '/health') return next();
  const match = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(req.get('authorization') || '');
  if (match) {
    const decoded = Buffer.from(match[1], 'base64').toString('utf8');
    const colon = decoded.indexOf(':');
    if (colon >= 0 && decoded.slice(0, colon) === 'istam' && constantTimeTextMatch(decoded.slice(colon + 1), previewKey)) {
      return next();
    }
  }
  res.set('WWW-Authenticate', 'Basic realm="Aperçu privé ISTAM", charset="UTF-8"');
  res.set('Cache-Control', 'no-store');
  res.status(401).type('text/plain').send('Aperçu privé. Identifiants requis.');
});

app.use(express.json({ limit: '1mb' }));
app.use(session({
  name: 'istam_admin_session',
  secret: process.env.SESSION_SECRET,
  store: sessionStore,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: SESSION_TTL_MS,
  },
}));

app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

const apiLimiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false });
const authLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 8, standardHeaders: 'draft-8', legacyHeaders: false });
app.use('/api', apiLimiter);

function requireSameOrigin(req, res, next) {
  const origin = req.get('origin');
  const host = req.get('host');
  if (!origin || !host) return res.status(403).json({ error: 'Origine de la requête invalide.' });
  let requestOrigin;
  try {
    requestOrigin = new URL(`${req.protocol}://${host}`).origin;
  } catch {
    return res.status(403).json({ error: 'Origine de la requête invalide.' });
  }
  if (origin !== requestOrigin) return res.status(403).json({ error: 'Requête intersite refusée.' });
  next();
}

function requireAdmin(req, res, next) {
  if (!req.session?.adminId) return res.status(401).json({ error: 'Connexion requise.' });
  next();
}

function constantTimeTextMatch(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  const left = createHash('sha256').update(provided).digest();
  const right = createHash('sha256').update(expected).digest();
  return timingSafeEqual(left, right);
}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${Buffer.from(derived).toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const [algorithm, saltHex, hashHex] = String(stored || '').split('$');
  if (algorithm !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = Buffer.from(await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function validPassword(value) {
  return typeof value === 'string' && value.length >= 12 && value.length <= 128;
}

function readPostInput(body) {
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  const summary = typeof body?.summary === 'string' ? body.summary.trim() : '';
  const content = typeof body?.content === 'string' ? body.content.trim() : '';
  const status = body?.status;
  if (!title || title.length > 160) throw new Error('Le titre est obligatoire et doit contenir au plus 160 caractères.');
  if (summary.length > 360) throw new Error('Le résumé doit contenir au plus 360 caractères.');
  if (!content || content.length > 30_000) throw new Error('Le texte est obligatoire et doit contenir au plus 30 000 caractères.');
  if (!['draft', 'published'].includes(status)) throw new Error('Choisissez un statut valide.');
  return { title, summary, content, status };
}

function makeSlug(title) {
  const stem = title.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 130) || 'publication';
  return `${stem}-${randomBytes(3).toString('hex')}`;
}

async function logAction(client, actorId, action, targetId = null, details = {}) {
  await client.query(
    'INSERT INTO audit_events (actor_admin_id, action, target_id, details) VALUES ($1, $2, $3, $4)',
    [actorId, action, targetId, JSON.stringify(details)],
  );
}

const loginPath = '/api/admin/login';
app.get('/api/admin/setup-status', async (_req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT EXISTS (SELECT 1 FROM admins) AS has_admin');
    res.json({
      setupRequired: !rows[0].has_admin && Boolean(process.env.INITIAL_ADMIN_SETUP_KEY),
      hasAdmin: Boolean(rows[0].has_admin),
    });
  } catch (error) { next(error); }
});

app.post('/api/admin/setup', authLimiter, requireSameOrigin, async (req, res, next) => {
  const { setupKey, email: rawEmail, password } = req.body || {};
  if (!process.env.INITIAL_ADMIN_SETUP_KEY || !constantTimeTextMatch(setupKey, process.env.INITIAL_ADMIN_SETUP_KEY)) {
    return res.status(403).json({ error: 'Clé de première configuration invalide.' });
  }
  const email = normalizeEmail(rawEmail);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'Adresse email invalide.' });
  }
  if (!validPassword(password)) return res.status(400).json({ error: 'Choisissez un mot de passe d’au moins 12 caractères.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('istam-first-admin'))");
    const { rows } = await client.query('SELECT COUNT(*)::int AS count FROM admins');
    if (rows[0].count > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Le compte administrateur initial existe déjà.' });
    }
    const passwordHash = await hashPassword(password);
    const inserted = await client.query(
      'INSERT INTO admins (email, password_hash) VALUES ($1, $2) RETURNING id, email',
      [email, passwordHash],
    );
    await logAction(client, inserted.rows[0].id, 'admin.initialized', null, { email });
    await client.query('COMMIT');
    req.session.regenerate((error) => {
      if (error) return next(error);
      req.session.adminId = inserted.rows[0].id;
      req.session.adminEmail = inserted.rows[0].email;
      req.session.save((saveError) => {
        if (saveError) return next(saveError);
        res.status(201).json({ admin: { email: inserted.rows[0].email } });
      });
    });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error.code === '23505') return res.status(409).json({ error: 'Cette adresse email est déjà utilisée.' });
    next(error);
  } finally { client.release(); }
});

app.post('/api/admin/password-reset', authLimiter, requireSameOrigin, async (req, res, next) => {
  const resetKey = typeof req.body?.resetKey === 'string' ? req.body.resetKey : '';
  const expectedKey = process.env.ADMIN_PASSWORD_RESET_KEY || '';
  const email = normalizeEmail(req.body?.email);
  const password = req.body?.password;
  const invalidDetails = 'Clé de récupération, adresse ou mot de passe invalide.';
  if (!expectedKey || !constantTimeTextMatch(resetKey, expectedKey)) {
    return res.status(403).json({ error: invalidDetails });
  }
  if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email) || email.length > 254 || !validPassword(password)) {
    return res.status(400).json({ error: invalidDetails });
  }

  const resetKeyHash = createHash('sha256').update(resetKey).digest('hex');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('istam-admin-password-reset'))");
    const used = await client.query(
      "SELECT 1 FROM audit_events WHERE action = 'admin.password_reset' AND details ->> 'resetKeyHash' = $1 LIMIT 1",
      [resetKeyHash],
    );
    if (used.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Cette clé de récupération a déjà été utilisée.' });
    }
    const account = await client.query('SELECT id FROM admins WHERE email = $1 FOR UPDATE', [email]);
    if (!account.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: invalidDetails });
    }
    const adminId = account.rows[0].id;
    const passwordHash = await hashPassword(password);
    await client.query('UPDATE admins SET password_hash = $1 WHERE id = $2', [passwordHash, adminId]);
    await client.query("DELETE FROM sessions WHERE sess ->> 'adminId' = $1", [adminId]);
    await logAction(client, adminId, 'admin.password_reset', adminId, { resetKeyHash });
    await client.query('COMMIT');
    res.json({ message: 'Mot de passe réinitialisé. Connectez-vous avec le nouveau mot de passe.' });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    next(error);
  } finally { client.release(); }
});

app.post(loginPath, authLimiter, requireSameOrigin, async (req, res, next) => {
  const email = normalizeEmail(req.body?.email);
  const password = req.body?.password;
  if (!email || typeof password !== 'string' || password.length > 128) {
    return res.status(400).json({ error: 'Adresse email ou mot de passe invalide.' });
  }
  try {
    const result = await pool.query('SELECT id, email, password_hash FROM admins WHERE email = $1', [email]);
    const admin = result.rows[0];
    const matched = await verifyPassword(password, admin?.password_hash);
    if (!admin || !matched) return res.status(401).json({ error: 'Adresse email ou mot de passe incorrect.' });
    await pool.query('UPDATE admins SET last_login_at = now() WHERE id = $1', [admin.id]);
    await req.session.regenerate((error) => {
      if (error) return next(error);
      req.session.adminId = admin.id;
      req.session.adminEmail = admin.email;
      req.session.save((saveError) => {
        if (saveError) return next(saveError);
        res.json({ admin: { email: admin.email } });
      });
    });
  } catch (error) { next(error); }
});

app.get('/api/admin/me', (req, res) => {
  if (!req.session?.adminId) return res.status(401).json({ error: 'Connexion requise.' });
  res.json({ admin: { email: req.session.adminEmail } });
});

app.post('/api/admin/logout', requireSameOrigin, requireAdmin, (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie('istam_admin_session', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax' });
    res.status(204).end();
  });
});

app.get('/api/publications', async (_req, res, next) => {
  try {
    const { rows } = await pool.query(`
      SELECT p.id, p.title, p.slug, p.summary, p.published_at,
             (SELECT m.id FROM media m WHERE m.post_id = p.id AND m.mime_type LIKE 'image/%' ORDER BY m.created_at LIMIT 1) AS image_id
      FROM posts p
      WHERE p.status = 'published' AND p.published_at <= now()
      ORDER BY p.published_at DESC, p.created_at DESC
      LIMIT 30
    `);
    res.json({ publications: rows.map((row) => ({
      title: row.title,
      slug: row.slug,
      summary: row.summary,
      published_at: row.published_at,
      imageUrl: row.image_id ? `/api/media/${row.image_id}` : null,
    })) });
  } catch (error) { next(error); }
});

app.get('/api/publications/:slug', async (req, res, next) => {
  try {
    const { rows } = await pool.query(`
      SELECT p.id, p.title, p.slug, p.summary, p.content, p.published_at
      FROM posts p
      WHERE p.slug = $1 AND p.status = 'published' AND p.published_at <= now()
      LIMIT 1
    `, [req.params.slug]);
    if (!rows[0]) return res.status(404).json({ error: 'Publication introuvable.' });
    const media = await pool.query(
      'SELECT id, file_name, mime_type, size_bytes FROM media WHERE post_id = $1 ORDER BY created_at',
      [rows[0].id],
    );
    res.json({ publication: {
      title: rows[0].title,
      slug: rows[0].slug,
      summary: rows[0].summary,
      content: rows[0].content,
      published_at: rows[0].published_at,
      media: media.rows.map((item) => ({ ...item, url: `/api/media/${item.id}` })),
    } });
  } catch (error) { next(error); }
});

app.get('/api/admin/posts', requireAdmin, async (_req, res, next) => {
  try {
    const { rows } = await pool.query(`
      SELECT p.id, p.title, p.slug, p.summary, p.content, p.status, p.created_at, p.updated_at, p.published_at,
        COALESCE((SELECT json_agg(json_build_object('id', m.id, 'fileName', m.file_name, 'mimeType', m.mime_type, 'sizeBytes', m.size_bytes) ORDER BY m.created_at)
                  FROM media m WHERE m.post_id = p.id), '[]'::json) AS media
      FROM posts p ORDER BY p.updated_at DESC
    `);
    res.json({ publications: rows });
  } catch (error) { next(error); }
});

app.post('/api/admin/posts', requireSameOrigin, requireAdmin, async (req, res, next) => {
  let input;
  try { input = readPostInput(req.body); } catch (error) { return res.status(400).json({ error: error.message }); }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(`
      INSERT INTO posts (title, slug, summary, content, status, author_admin_id, published_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING id, title, slug, summary, content, status, created_at, updated_at, published_at
    `, [input.title, makeSlug(input.title), input.summary, input.content, input.status, req.session.adminId,
      input.status === 'published' ? new Date() : null]);
    await logAction(client, req.session.adminId, input.status === 'published' ? 'publication.created_and_published' : 'publication.created', result.rows[0].id);
    await client.query('COMMIT');
    res.status(201).json({ publication: result.rows[0] });
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); next(error); }
  finally { client.release(); }
});

app.put('/api/admin/posts/:id', requireSameOrigin, requireAdmin, async (req, res, next) => {
  let input;
  try { input = readPostInput(req.body); } catch (error) { return res.status(400).json({ error: error.message }); }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(`
      UPDATE posts SET title = $2, summary = $3, content = $4, status = $5, updated_at = now(),
        published_at = CASE WHEN $6 THEN COALESCE(published_at, now()) ELSE NULL END
      WHERE id = $1
      RETURNING id, title, slug, summary, content, status, created_at, updated_at, published_at
    `, [req.params.id, input.title, input.summary, input.content, input.status, input.status === 'published']);
    if (!result.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Publication introuvable.' });
    }
    await logAction(client, req.session.adminId, input.status === 'published' ? 'publication.published_or_updated' : 'publication.unpublished_or_updated', result.rows[0].id);
    await client.query('COMMIT');
    res.json({ publication: result.rows[0] });
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); next(error); }
  finally { client.release(); }
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
});
const allowedMedia = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['application/pdf', 'pdf'],
]);

app.post('/api/admin/posts/:id/media', requireSameOrigin, requireAdmin, upload.single('file'), async (req, res, next) => {
  if (!storageReady || !s3) return res.status(503).json({ error: 'Le stockage des pièces jointes n’est pas configuré.' });
  if (!req.file) return res.status(400).json({ error: 'Choisissez une image ou un document.' });
  try {
    const postResult = await pool.query('SELECT id FROM posts WHERE id = $1', [req.params.id]);
    if (!postResult.rows[0]) return res.status(404).json({ error: 'Publication introuvable.' });
    const detected = await fileTypeFromBuffer(req.file.buffer);
    const extension = detected && allowedMedia.get(detected.mime);
    if (!extension) return res.status(415).json({ error: 'Formats acceptés : JPEG, PNG, WebP ou PDF.' });
    const name = path.basename(req.file.originalname).replace(/[\r\n"\\/]/g, '_').slice(0, 160) || `fichier.${extension}`;
    const id = randomUUID();
    const key = `publications/${req.params.id}/${id}.${extension}`;
    await s3.send(new PutObjectCommand({
      Bucket: MEDIA_BUCKET,
      Key: key,
      Body: req.file.buffer,
      ContentLength: req.file.size,
      ContentType: detected.mime,
      CacheControl: 'private, no-store',
    }));
    try {
      const result = await pool.query(`
        INSERT INTO media (id, post_id, storage_key, file_name, mime_type, size_bytes, uploaded_by_admin_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING id, file_name, mime_type, size_bytes, created_at
      `, [id, req.params.id, key, name, detected.mime, req.file.size, req.session.adminId]);
      res.status(201).json({ media: { ...result.rows[0], url: `/api/media/${id}` } });
    } catch (error) {
      await s3.send(new DeleteObjectCommand({ Bucket: MEDIA_BUCKET, Key: key })).catch(() => {});
      throw error;
    }
  } catch (error) { next(error); }
});

app.delete('/api/admin/media/:id', requireSameOrigin, requireAdmin, async (req, res, next) => {
  if (!storageReady || !s3) return res.status(503).json({ error: 'Le stockage des pièces jointes n’est pas configuré.' });
  try {
    const result = await pool.query('SELECT id, storage_key FROM media WHERE id = $1', [req.params.id]);
    const media = result.rows[0];
    if (!media) return res.status(404).json({ error: 'Pièce jointe introuvable.' });
    await s3.send(new DeleteObjectCommand({ Bucket: MEDIA_BUCKET, Key: media.storage_key }));
    await pool.query('DELETE FROM media WHERE id = $1', [media.id]);
    await pool.query(
      'INSERT INTO audit_events (actor_admin_id, action, target_id) VALUES ($1, $2, $3)',
      [req.session.adminId, 'media.deleted', media.id],
    );
    res.status(204).end();
  } catch (error) { next(error); }
});

app.delete('/api/admin/posts/:id', requireSameOrigin, requireAdmin, async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const post = await client.query('SELECT id FROM posts WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!post.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Publication introuvable.' });
    }
    const media = await client.query('SELECT id, storage_key FROM media WHERE post_id = $1', [req.params.id]);
    if (media.rows.length && (!storageReady || !s3)) {
      await client.query('ROLLBACK');
      return res.status(503).json({ error: 'Le stockage des pièces jointes n’est pas configuré.' });
    }
    for (const item of media.rows) {
      await s3.send(new DeleteObjectCommand({ Bucket: MEDIA_BUCKET, Key: item.storage_key }));
    }
    await client.query('DELETE FROM posts WHERE id = $1', [req.params.id]);
    await logAction(client, req.session.adminId, 'publication.deleted', req.params.id, { mediaCount: media.rows.length });
    await client.query('COMMIT');
    res.status(204).end();
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); next(error); }
  finally { client.release(); }
});

app.get('/api/media/:id', async (req, res, next) => {
  if (!storageReady || !s3) return res.status(503).end();
  try {
    const { rows } = await pool.query(`
      SELECT m.storage_key, m.file_name, m.mime_type, m.size_bytes,
             (p.status = 'published' AND p.published_at <= now()) AS is_public
      FROM media m JOIN posts p ON p.id = m.post_id
      WHERE m.id = $1
    `, [req.params.id]);
    const media = rows[0];
    if (!media || (!media.is_public && !req.session?.adminId)) return res.status(404).end();
    const object = await s3.send(new GetObjectCommand({ Bucket: MEDIA_BUCKET, Key: media.storage_key }));
    res.set('Content-Type', media.mime_type);
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Length', String(media.size_bytes));
    res.set('Cache-Control', media.is_public ? 'public, max-age=900' : 'private, no-store');
    const filename = encodeURIComponent(media.file_name).replace(/['()]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
    res.set('Content-Disposition', `${media.mime_type.startsWith('image/') ? 'inline' : 'attachment'}; filename*=UTF-8''${filename}`);
    if (!object.Body) return res.status(404).end();
    object.Body.on('error', next).pipe(res);
  } catch (error) { next(error); }
});

app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok' });
  } catch {
    res.status(503).json({ status: 'unavailable' });
  }
});

const sendSiteFile = (name) => (_req, res, next) => {
  res.sendFile(path.join(siteDir, name), (error) => { if (error) next(error); });
};
app.get('/', sendSiteFile('index.html'));
app.get(['/admin', '/admin.html'], sendSiteFile('admin.html'));
app.get(['/actualite', '/actualite.html'], sendSiteFile('article.html'));
app.get(['/istam.jpg', '/istam-hero-illustration.jpg'], (req, res, next) => {
  const assetName = req.path.slice(1);
  res.sendFile(path.join(__dirname, assetName), (error) => { if (error) next(error); });
});
app.use(express.static(siteDir, { dotfiles: 'deny', index: false, maxAge: '5m' }));
app.use((_req, res) => res.status(404).send('Page introuvable.'));

app.use((error, _req, res, _next) => {
  if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'La taille maximale d’un fichier est de 10 Mo.' });
  }
  console.error('ISTAM request error:', { name: error?.name || 'Error', code: error?.code || 'UNKNOWN', position: error?.position || null, routine: error?.routine || null });
  if (res.headersSent) return;
  res.status(500).json({ error: 'Une erreur est survenue. Réessayez plus tard.' });
});

async function start() {
  const migration = await fs.readFile(path.join(__dirname, 'migrations', '001_initial.sql'), 'utf8');
  const required = ['admins', 'posts', 'media', 'audit_events', 'sessions'];
  const tables = await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
  const existing = new Set(tables.rows.map((row) => row.tablename));
  if (required.some((table) => !existing.has(table))) {
    throw new Error('ISTAM database is not initialized. Apply migrations/001_initial.sql before starting the service.');
  }
  if (!migration.includes('CREATE TABLE')) throw new Error('The ISTAM database migration file is invalid.');
  await pool.query('SELECT 1');
  app.listen(PORT, '0.0.0.0', () => console.log(`ISTAM app listening on port ${PORT}`));
}

start().catch((error) => {
  console.error('ISTAM startup failed:', error.message);
  process.exit(1);
});
