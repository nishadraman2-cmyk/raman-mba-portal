/**
 * Cloudflare Worker Backend for study.ramanmbalpu.in (Stage 2)
 * Bindings required in wrangler.toml:
 *   - ASSETS: Static assets directory (./public)
 *   - DB: Cloudflare D1 Database
 *   - BUCKET: Cloudflare R2 Bucket
 */

const SESSION_COOKIE = 'lpu_admin_session';

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers }
  });
}

function getCookie(req, name) {
  const raw = req.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

async function hmacSign(data, secret) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function hashPassword(password, saltHex) {
  const enc = new TextEncoder();
  const salt = saltHex
    ? new Uint8Array(saltHex.match(/.{1,2}/g).map(b => parseInt(b, 16)))
    : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256);
  const hashHex = [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
  const outSalt = [...salt].map(b => b.toString(16).padStart(2, '0')).join('');
  return { hashHex, saltHex: outSalt };
}

async function verifySession(req, env) {
  const token = getCookie(req, SESSION_COOKIE);
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const secret = env.SESSION_SECRET || 'dev-only-change-in-production';
  const expected = await hmacSign(payloadB64, secret);
  if (sig !== expected) return null;
  try {
    const payload = JSON.parse(atob(payloadB64));
    if (Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

async function createSessionCookie(username, env) {
  const payload = btoa(JSON.stringify({ u: username, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 }));
  const secret = env.SESSION_SECRET || 'dev-only-change-in-production';
  const sig = await hmacSign(payload, secret);
  const token = `${payload}.${sig}`;
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Secure; Max-Age=604800`;
}

function slugify(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + Date.now().toString(36);
}

function validateMcqPayload(b) {
  if (!b.question || !String(b.question).trim()) return 'Question text is required.';
  if (!Array.isArray(b.options) || b.options.length !== 4 || b.options.some(o => !String(o || '').trim())) {
    return 'All 4 answer options are required.';
  }
  const idx = Number(b.correct_index);
  if (!Number.isInteger(idx) || idx < 0 || idx > 3) return 'Correct answer must be between 0 and 3.';
  if (!Number(b.subject_id) || !Number(b.unit_id)) return 'Subject and unit are required.';
  return null;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;

    try {
      // ==================== PUBLIC FILE SERVING (R2) ====================
      if (path.startsWith('/api/files/') && method === 'GET') {
        const key = decodeURIComponent(path.replace('/api/files/', ''));
        if (!env.BUCKET) return json({ error: 'R2 bucket not configured' }, 503);
        const obj = await env.BUCKET.get(key);
        if (!obj) return new Response('File not found', { status: 404 });
        const headers = new Headers();
        obj.writeHttpMetadata(headers);
        headers.set('Cache-Control', 'public, max-age=86400');
        return new Response(obj.body, { headers });
      }

      // ==================== PUBLIC READ API ====================
      if (path === '/api/bootstrap' && method === 'GET') {
        if (!env.DB) return json({ error: 'D1 database not configured' }, 503);
        const [settingsRows, subjects, units, announcements, founder, mockTests] = await Promise.all([
          env.DB.prepare('SELECT key, value FROM site_settings').all(),
          env.DB.prepare('SELECT * FROM subjects ORDER BY sort_order, id').all(),
          env.DB.prepare('SELECT * FROM units ORDER BY subject_id, unit_number').all(),
          env.DB.prepare('SELECT * FROM announcements WHERE is_published = 1 ORDER BY is_important DESC, created_at DESC LIMIT 20').all(),
          env.DB.prepare('SELECT * FROM founder_profile WHERE id = 1').first(),
          env.DB.prepare('SELECT * FROM mock_tests WHERE is_active = 1 ORDER BY id DESC').all().catch(() => ({ results: [] }))
        ]);
        const settings = {};
        for (const r of (settingsRows.results || [])) settings[r.key] = r.value;
        return json({
          settings,
          subjects: subjects.results || [],
          units: units.results || [],
          announcements: announcements.results || [],
          founder: founder || null,
          mock_tests: mockTests.results || []
        });
      }

      if (path === '/api/mcqs' && method === 'GET') {
        const sid = url.searchParams.get('subject_id');
        const uid = url.searchParams.get('unit_id');
        let sql = 'SELECT * FROM mcqs WHERE 1=1';
        const params = [];
        if (sid) { sql += ' AND subject_id = ?'; params.push(Number(sid)); }
        if (uid) { sql += ' AND unit_id = ?'; params.push(Number(uid)); }
        sql += ' ORDER BY id DESC';
        const res = await env.DB.prepare(sql).bind(...params).all();
        return json(res.results || []);
      }

      if (path === '/api/mock-tests' && method === 'GET') {
        const res = await env.DB.prepare('SELECT * FROM mock_tests WHERE is_active = 1 ORDER BY id DESC').all();
        return json(res.results || []);
      }

      if (path === '/api/test-results' && method === 'POST') {
        const b = await req.json();
        const total = Number(b.total_questions || 0);
        const correct = Number(b.correct_count || 0);
        const wrong = Number(b.wrong_count || 0);
        const unattempted = Number(b.unattempted_count || Math.max(0, total - correct - wrong));
        const score = Number(b.score ?? correct);
        const pct = Number(b.percentage ?? (total ? ((correct / total) * 100).toFixed(2) : 0));
        await env.DB.prepare(
          `INSERT INTO test_results (student_name, scope, total_questions, correct_count, wrong_count, unattempted_count, percentage, score, duration_seconds)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          String(b.student_name || 'Student').slice(0, 80),
          String(b.scope || 'Mixed').slice(0, 120),
          total, correct, wrong, unattempted, pct, score,
          Number(b.duration_seconds || 0)
        ).run();
        return json({ ok: true, score });
      }

      if (path === '/api/materials' && method === 'GET') {
        const res = await env.DB.prepare('SELECT m.*, s.name AS subject_name FROM materials m LEFT JOIN subjects s ON m.subject_id = s.id ORDER BY m.created_at DESC').all();
        return json(res.results || []);
      }

      if (path === '/api/videos' && method === 'GET') {
        const res = await env.DB.prepare('SELECT v.*, s.name AS subject_name FROM videos v LEFT JOIN subjects s ON v.subject_id = s.id ORDER BY v.created_at DESC').all();
        return json(res.results || []);
      }

      if (path === '/api/announcements' && method === 'GET') {
        const res = await env.DB.prepare('SELECT * FROM announcements WHERE is_published = 1 ORDER BY is_important DESC, created_at DESC').all();
        return json(res.results || []);
      }

      if (path === '/api/resources' && method === 'GET') {
        const res = await env.DB.prepare('SELECT * FROM resources ORDER BY created_at DESC').all();
        return json(res.results || []);
      }

      if (path === '/api/blogs' && method === 'GET') {
        const res = await env.DB.prepare("SELECT * FROM blogs WHERE status = 'published' ORDER BY created_at DESC").all();
        return json(res.results || []);
      }

      if (path === '/api/feedback' && method === 'POST') {
        const b = await req.json();
        if (!b.name || !b.message) return json({ error: 'Name and message are required' }, 400);
        await env.DB.prepare('INSERT INTO feedback_messages (name, email, subject, message) VALUES (?, ?, ?, ?)')
          .bind(String(b.name).slice(0, 100), String(b.email || '').slice(0, 120), String(b.subject || 'General').slice(0, 120), String(b.message).slice(0, 2000)).run();
        return json({ ok: true });
      }

      // ==================== ADMIN AUTH API ====================
      if (path === '/api/admin/login' && method === 'POST') {
        const { username, password } = await req.json();
        if (!username || !password) return json({ error: 'Username and password required' }, 400);

        const row = await env.DB.prepare('SELECT * FROM admin_users WHERE username = ?').bind(username).first();
        let valid = false;
        if (row) {
          const { hashHex } = await hashPassword(password, row.password_salt);
          valid = hashHex === row.password_hash;
        } else {
          const envUser = env.ADMIN_USERNAME || 'admin';
          const envPass = env.ADMIN_PASSWORD;
          if (envPass && username === envUser && password === envPass) {
            valid = true;
            const { hashHex, saltHex } = await hashPassword(password);
            await env.DB.prepare('INSERT INTO admin_users (username, password_hash, password_salt) VALUES (?, ?, ?)')
              .bind(username, hashHex, saltHex).run();
          }
        }
        if (!valid) return json({ error: 'Invalid credentials' }, 401);
        const cookie = await createSessionCookie(username, env);
        return json({ ok: true, username }, 200, { 'Set-Cookie': cookie });
      }

      if (path === '/api/admin/logout' && method === 'POST') {
        return json({ ok: true }, 200, {
          'Set-Cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Secure; Max-Age=0`
        });
      }

      if (path === '/api/admin/me' && method === 'GET') {
        const sess = await verifySession(req, env);
        if (!sess) return json({ authenticated: false }, 401);
        return json({ authenticated: true, username: sess.u });
      }

      // ==================== PROTECTED ADMIN ROUTES ====================
      if (path.startsWith('/api/admin/')) {
        const sess = await verifySession(req, env);
        if (!sess) return json({ error: 'Unauthorized' }, 401);

        // Overview counts
        if (path === '/api/admin/overview' && method === 'GET') {
          const [mat, mcq, mock, vid, ann, blog, img, resu, fb] = await Promise.all([
            env.DB.prepare('SELECT COUNT(*) AS c FROM materials').first(),
            env.DB.prepare('SELECT COUNT(*) AS c FROM mcqs').first(),
            env.DB.prepare('SELECT COUNT(*) AS c FROM mock_tests').first(),
            env.DB.prepare('SELECT COUNT(*) AS c FROM videos').first(),
            env.DB.prepare('SELECT COUNT(*) AS c FROM announcements').first(),
            env.DB.prepare('SELECT COUNT(*) AS c FROM blogs').first(),
            env.DB.prepare('SELECT COUNT(*) AS c FROM images').first().catch(() => ({ c: 0 })),
            env.DB.prepare('SELECT COUNT(*) AS c FROM test_results').first(),
            env.DB.prepare('SELECT COUNT(*) AS c FROM feedback_messages').first()
          ]);
          return json({
            materials: mat?.c || 0, mcqs: mcq?.c || 0, mock_tests: mock?.c || 0,
            videos: vid?.c || 0, announcements: ann?.c || 0, blogs: blog?.c || 0,
            images: img?.c || 0, test_results: resu?.c || 0, feedback: fb?.c || 0
          });
        }

        // Password change
        if (path === '/api/admin/change-password' && method === 'POST') {
          const { current_password, new_password } = await req.json();
          if (!new_password || new_password.length < 8) return json({ error: 'New password must be at least 8 characters' }, 400);
          const row = await env.DB.prepare('SELECT * FROM admin_users WHERE username = ?').bind(sess.u).first();
          if (!row) return json({ error: 'Admin user not found' }, 404);
          const check = await hashPassword(current_password || '', row.password_salt);
          if (check.hashHex !== row.password_hash) return json({ error: 'Current password is incorrect' }, 400);
          const updated = await hashPassword(new_password);
          await env.DB.prepare("UPDATE admin_users SET password_hash = ?, password_salt = ?, updated_at = datetime('now') WHERE id = ?")
            .bind(updated.hashHex, updated.saltHex, row.id).run();
          return json({ ok: true });
        }

        // File upload to R2 (PDFs, images, logos)
        if (path === '/api/admin/upload' && method === 'POST') {
          if (!env.BUCKET) return json({ error: 'R2 bucket not configured' }, 503);
          const form = await req.formData();
          const file = form.get('file');
          if (!file || typeof file === 'string') return json({ error: 'No file provided' }, 400);
          if (file.size > 25 * 1024 * 1024) return json({ error: 'File exceeds 25MB limit' }, 400);
          const folder = String(form.get('folder') || 'uploads').replace(/[^a-zA-Z0-9_-]/g, '');
          const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
          const key = `${folder}/${Date.now()}-${safeName}`;
          await env.BUCKET.put(key, await file.arrayBuffer(), {
            httpMetadata: { contentType: file.type || 'application/octet-stream' }
          });
          return json({ ok: true, key, file_name: file.name, mime_type: file.type, size_bytes: file.size, url: `/api/files/${encodeURIComponent(key)}` });
        }

        // Images Library CRUD
        if (path === '/api/admin/images') {
          if (method === 'GET') return json((await env.DB.prepare('SELECT * FROM images ORDER BY created_at DESC').all()).results || []);
          if (method === 'POST') {
            const b = await req.json();
            if (!b.title || !b.file_key) return json({ error: 'Title and file_key are required' }, 400);
            await env.DB.prepare('INSERT INTO images (title, alt_text, file_key, file_name, mime_type, size_bytes) VALUES (?,?,?,?,?,?)')
              .bind(b.title, b.alt_text || '', b.file_key, b.file_name || b.file_key, b.mime_type || 'image/jpeg', Number(b.size_bytes || 0)).run();
            return json({ ok: true });
          }
        }
        if (path.startsWith('/api/admin/images/')) {
          const id = Number(path.split('/').pop());
          if (method === 'PUT') {
            const b = await req.json();
            const existing = await env.DB.prepare('SELECT file_key FROM images WHERE id = ?').bind(id).first();
            if (b.file_key && existing?.file_key && existing.file_key !== b.file_key && env.BUCKET) {
              await env.BUCKET.delete(existing.file_key);
            }
            await env.DB.prepare(
              'UPDATE images SET title=?, alt_text=?, file_key=COALESCE(?,file_key), file_name=COALESCE(?,file_name), mime_type=COALESCE(?,mime_type) WHERE id=?'
            ).bind(b.title, b.alt_text || '', b.file_key || null, b.file_name || null, b.mime_type || null, id).run();
            return json({ ok: true });
          }
          if (method === 'DELETE') {
            const row = await env.DB.prepare('SELECT file_key FROM images WHERE id = ?').bind(id).first();
            if (row?.file_key && env.BUCKET) await env.BUCKET.delete(row.file_key);
            await env.DB.prepare('DELETE FROM images WHERE id = ?').bind(id).run();
            return json({ ok: true });
          }
        }

        // Site Appearance Settings
        if (path === '/api/admin/settings') {
          if (method === 'GET') {
            const rows = await env.DB.prepare('SELECT key, value FROM site_settings').all();
            const settings = {};
            for (const r of (rows.results || [])) settings[r.key] = r.value;
            return json(settings);
          }
          if (method === 'PUT') {
            const body = await req.json();
            const stmts = Object.entries(body).map(([k, v]) =>
              env.DB.prepare("INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')")
                .bind(String(k), String(v))
            );
            if (stmts.length) await env.DB.batch(stmts);
            return json({ ok: true });
          }
        }

        // Founder Profile
        if (path === '/api/admin/founder') {
          if (method === 'GET') return json(await env.DB.prepare('SELECT * FROM founder_profile WHERE id = 1').first());
          if (method === 'PUT') {
            const b = await req.json();
            await env.DB.prepare(
              `UPDATE founder_profile SET name=?, role_title=?, mission=?, bio=?, photo_key=?, disclaimer=?, updated_at=datetime('now') WHERE id = 1`
            ).bind(b.name, b.role_title, b.mission, b.bio, b.photo_key || null, b.disclaimer).run();
            return json({ ok: true });
          }
        }

        // Study Materials CRUD (with PUT edit & R2 replace)
        if (path === '/api/admin/materials') {
          if (method === 'GET') return json((await env.DB.prepare('SELECT m.*, s.name AS subject_name FROM materials m LEFT JOIN subjects s ON m.subject_id = s.id ORDER BY m.created_at DESC').all()).results || []);
          if (method === 'POST') {
            const b = await req.json();
            if (!b.title) return json({ error: 'Title is required' }, 400);
            await env.DB.prepare(
              'INSERT INTO materials (title, description, subject_id, unit_number, material_type, file_key, file_name, external_url) VALUES (?,?,?,?,?,?,?,?)'
            ).bind(b.title, b.description || '', b.subject_id || null, b.unit_number || null, b.material_type || 'pdf', b.file_key || null, b.file_name || null, b.external_url || null).run();
            return json({ ok: true });
          }
        }
        if (path.startsWith('/api/admin/materials/')) {
          const id = Number(path.split('/').pop());
          if (method === 'PUT') {
            const b = await req.json();
            const existing = await env.DB.prepare('SELECT file_key FROM materials WHERE id = ?').bind(id).first();
            if (b.file_key && existing?.file_key && existing.file_key !== b.file_key && env.BUCKET) {
              await env.BUCKET.delete(existing.file_key);
            }
            await env.DB.prepare(
              `UPDATE materials SET title=?, description=?, subject_id=?, unit_number=?, material_type=?,
               file_key=COALESCE(?, file_key), file_name=COALESCE(?, file_name), external_url=? WHERE id=?`
            ).bind(b.title, b.description || '', b.subject_id || null, b.unit_number || null, b.material_type || 'pdf', b.file_key || null, b.file_name || null, b.external_url || null, id).run();
            return json({ ok: true });
          }
          if (method === 'DELETE') {
            const row = await env.DB.prepare('SELECT file_key FROM materials WHERE id = ?').bind(id).first();
            if (row?.file_key && env.BUCKET) await env.BUCKET.delete(row.file_key);
            await env.DB.prepare('DELETE FROM materials WHERE id = ?').bind(id).run();
            return json({ ok: true });
          }
        }

        // MCQs CRUD (with PUT edit & validation)
        if (path === '/api/admin/mcqs') {
          if (method === 'GET') return json((await env.DB.prepare('SELECT * FROM mcqs ORDER BY id DESC LIMIT 1000').all()).results || []);
          if (method === 'POST') {
            const b = await req.json();
            const err = validateMcqPayload(b);
            if (err) return json({ error: err }, 400);
            await env.DB.prepare(
              'INSERT INTO mcqs (subject_id, unit_id, question, options_json, correct_index, explanation, source) VALUES (?,?,?,?,?,?,?)'
            ).bind(Number(b.subject_id), Number(b.unit_id), b.question.trim(), JSON.stringify(b.options.map(o => String(o).trim())), Number(b.correct_index), b.explanation || '', b.source || '').run();
            return json({ ok: true });
          }
        }
        if (path.startsWith('/api/admin/mcqs/')) {
          const id = Number(path.split('/').pop());
          if (method === 'PUT') {
            const b = await req.json();
            const err = validateMcqPayload(b);
            if (err) return json({ error: err }, 400);
            await env.DB.prepare(
              'UPDATE mcqs SET subject_id=?, unit_id=?, question=?, options_json=?, correct_index=?, explanation=?, source=? WHERE id=?'
            ).bind(Number(b.subject_id), Number(b.unit_id), b.question.trim(), JSON.stringify(b.options.map(o => String(o).trim())), Number(b.correct_index), b.explanation || '', b.source || '', id).run();
            return json({ ok: true });
          }
          if (method === 'DELETE') {
            await env.DB.prepare('DELETE FROM mcqs WHERE id = ?').bind(id).run();
            return json({ ok: true });
          }
        }

        // Mock Tests CRUD
        if (path === '/api/admin/mock-tests') {
          if (method === 'GET') return json((await env.DB.prepare('SELECT * FROM mock_tests ORDER BY id DESC').all()).results || []);
          if (method === 'POST') {
            const b = await req.json();
            if (!b.title) return json({ error: 'Mock test title is required' }, 400);
            await env.DB.prepare(
              'INSERT INTO mock_tests (title, subject_id, question_count, duration_minutes, marks_per_question, negative_marking, instructions, is_active) VALUES (?,?,?,?,?,?,?,?)'
            ).bind(
              b.title.trim(), b.subject_id ? Number(b.subject_id) : null,
              Number(b.question_count || 30), Number(b.duration_minutes || 60),
              Number(b.marks_per_question || 1), Number(b.negative_marking || 0),
              b.instructions || '', b.is_active === false ? 0 : 1
            ).run();
            return json({ ok: true });
          }
        }
        if (path.startsWith('/api/admin/mock-tests/')) {
          const id = Number(path.split('/').pop());
          if (method === 'PUT') {
            const b = await req.json();
            await env.DB.prepare(
              'UPDATE mock_tests SET title=?, subject_id=?, question_count=?, duration_minutes=?, marks_per_question=?, negative_marking=?, instructions=?, is_active=? WHERE id=?'
            ).bind(
              b.title.trim(), b.subject_id ? Number(b.subject_id) : null,
              Number(b.question_count || 30), Number(b.duration_minutes || 60),
              Number(b.marks_per_question || 1), Number(b.negative_marking || 0),
              b.instructions || '', b.is_active === false ? 0 : 1, id
            ).run();
            return json({ ok: true });
          }
          if (method === 'DELETE') {
            await env.DB.prepare('DELETE FROM mock_tests WHERE id = ?').bind(id).run();
            return json({ ok: true });
          }
        }

        // Videos CRUD
        if (path === '/api/admin/videos') {
          if (method === 'GET') return json((await env.DB.prepare('SELECT * FROM videos ORDER BY created_at DESC').all()).results || []);
          if (method === 'POST') {
            const b = await req.json();
            if (!b.title || !b.youtube_url) return json({ error: 'Title and YouTube URL required' }, 400);
            await env.DB.prepare('INSERT INTO videos (title, description, youtube_url, subject_id, unit_number) VALUES (?,?,?,?,?)')
              .bind(b.title, b.description || '', b.youtube_url, b.subject_id || null, b.unit_number || null).run();
            return json({ ok: true });
          }
        }
        if (path.startsWith('/api/admin/videos/')) {
          const id = Number(path.split('/').pop());
          if (method === 'PUT') {
            const b = await req.json();
            await env.DB.prepare('UPDATE videos SET title=?, description=?, youtube_url=?, subject_id=?, unit_number=? WHERE id=?')
              .bind(b.title, b.description || '', b.youtube_url, b.subject_id || null, b.unit_number || null, id).run();
            return json({ ok: true });
          }
          if (method === 'DELETE') {
            await env.DB.prepare('DELETE FROM videos WHERE id = ?').bind(id).run();
            return json({ ok: true });
          }
        }

        // Announcements CRUD (with image_key)
        if (path === '/api/admin/announcements') {
          if (method === 'GET') return json((await env.DB.prepare('SELECT * FROM announcements ORDER BY created_at DESC').all()).results || []);
          if (method === 'POST') {
            const b = await req.json();
            if (!b.title || !b.content) return json({ error: 'Title and content required' }, 400);
            await env.DB.prepare('INSERT INTO announcements (title, content, image_key, is_important, is_published) VALUES (?,?,?,?,?)')
              .bind(b.title, b.content, b.image_key || '', b.is_important ? 1 : 0, b.is_published === false ? 0 : 1).run();
            return json({ ok: true });
          }
        }
        if (path.startsWith('/api/admin/announcements/')) {
          const id = Number(path.split('/').pop());
          if (method === 'PUT') {
            const b = await req.json();
            await env.DB.prepare('UPDATE announcements SET title=?, content=?, image_key=?, is_important=?, is_published=? WHERE id=?')
              .bind(b.title, b.content, b.image_key || '', b.is_important ? 1 : 0, b.is_published === false ? 0 : 1, id).run();
            return json({ ok: true });
          }
          if (method === 'DELETE') {
            await env.DB.prepare('DELETE FROM announcements WHERE id = ?').bind(id).run();
            return json({ ok: true });
          }
        }

        // Resources CRUD
        if (path === '/api/admin/resources') {
          if (method === 'GET') return json((await env.DB.prepare('SELECT * FROM resources ORDER BY created_at DESC').all()).results || []);
          if (method === 'POST') {
            const b = await req.json();
            await env.DB.prepare('INSERT INTO resources (title, description, url, image_key, category) VALUES (?,?,?,?,?)')
              .bind(b.title, b.description || '', b.url || null, b.image_key || null, b.category || 'General').run();
            return json({ ok: true });
          }
        }
        if (path.startsWith('/api/admin/resources/')) {
          const id = Number(path.split('/').pop());
          if (method === 'DELETE') {
            await env.DB.prepare('DELETE FROM resources WHERE id = ?').bind(id).run();
            return json({ ok: true });
          }
        }

        // Blogs CRUD (with PUT edit & featured_image_key)
        if (path === '/api/admin/blogs') {
          if (method === 'GET') return json((await env.DB.prepare('SELECT * FROM blogs ORDER BY created_at DESC').all()).results || []);
          if (method === 'POST') {
            const b = await req.json();
            if (!b.title || !b.content) return json({ error: 'Title and content required' }, 400);
            await env.DB.prepare(
              'INSERT INTO blogs (title, slug, category, excerpt, content, featured_image_key, status) VALUES (?,?,?,?,?,?,?)'
            ).bind(b.title, slugify(b.title), b.category || 'Study Tips', b.excerpt || '', b.content, b.featured_image_key || null, b.status || 'draft').run();
            return json({ ok: true });
          }
        }
        if (path.startsWith('/api/admin/blogs/')) {
          const id = Number(path.split('/').pop());
          if (method === 'PUT') {
            const b = await req.json();
            await env.DB.prepare(
              "UPDATE blogs SET title=?, category=?, excerpt=?, content=?, featured_image_key=?, status=?, updated_at=datetime('now') WHERE id=?"
            ).bind(b.title, b.category || 'Study Tips', b.excerpt || '', b.content, b.featured_image_key || null, b.status || 'draft', id).run();
            return json({ ok: true });
          }
          if (method === 'DELETE') {
            await env.DB.prepare('DELETE FROM blogs WHERE id = ?').bind(id).run();
            return json({ ok: true });
          }
        }

        // Test Results & Feedback Inbox
        if (path === '/api/admin/test-results' && method === 'GET') {
          return json((await env.DB.prepare('SELECT * FROM test_results ORDER BY created_at DESC LIMIT 300').all()).results || []);
        }
        if (path === '/api/admin/feedback' && method === 'GET') {
          return json((await env.DB.prepare('SELECT * FROM feedback_messages ORDER BY created_at DESC LIMIT 300').all()).results || []);
        }
      }

      if (env.ASSETS) return env.ASSETS.fetch(req);
      return new Response('Not Found', { status: 404 });
    } catch (err) {
      return json({ error: err.message || 'Internal Server Error' }, 500);
    }
  }
};
