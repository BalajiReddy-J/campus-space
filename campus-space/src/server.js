import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDatabase } from './db.js';
import {
  checkRoomAvailability,
  getAllRoomsAvailability,
  getRoomDaySchedule,
  isValidDateString,
  isValidTimeRange,
} from './availability.js';
import {
  buildClearSessionCookie,
  buildSessionCookie,
  getSessionFromRequest,
  signSessionToken,
  verifyCredentials,
} from './auth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function requireRole(req, res, allowedRoles) {
  const session = getSessionFromRequest(req);
  if (!session) {
    sendJson(res, 401, { error: 'Authentication required. Please log in as HOD or Admin.' });
    return null;
  }
  if (!allowedRoles.includes(session.role)) {
    sendJson(res, 403, { error: 'You do not have permission to perform this action.' });
    return null;
  }
  return session;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(res, publicDir, urlPath) {
  let cleanPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  if (cleanPath === 'hod-login') {
    cleanPath = 'hod-login.html';
  } else if (cleanPath === 'login') {
    cleanPath = 'login.html';
  }
  const resolved = path.resolve(publicDir, cleanPath);
  const rootResolved = path.resolve(publicDir);

  if (!resolved.startsWith(rootResolved)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  fs.readFile(resolved, (err, data) => {
    if (err) {
      if (err.code === 'ENOENT') {
        sendJson(res, 404, { error: 'Not found' });
      } else {
        sendJson(res, 500, { error: 'Failed to read static asset' });
      }
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    });
    res.end(data);
  });
}

function formatToday() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Creates the Campus Space HTTP server and returns { server, db }.
 */
export function createAppServer(options = {}) {
  const db = initDatabase(options.dbPath);
  const publicDir =
    options.publicDir || path.resolve(__dirname, '..', 'public');

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = reqUrl.pathname;
    const method = req.method || 'GET';

    try {
      if (!pathname.startsWith('/api/')) {
        serveStatic(res, publicDir, pathname);
        return;
      }

      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, { ok: true, service: 'campus-space' });
        return;
      }

      if (method === 'GET' && pathname === '/api/auth/me') {
        const user = getSessionFromRequest(req);
        sendJson(res, 200, { user });
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/login') {
        const body = await readJsonBody(req);
        const { role, password, department_code = '' } = body;

        if (!['hod', 'admin'].includes(role)) {
          sendJson(res, 400, { error: "Role must be 'hod' or 'admin'." });
          return;
        }

        let deptCode = null;
        if (role === 'hod') {
          const dept = db
            .prepare('SELECT code FROM departments WHERE code = ?')
            .get(String(department_code).trim().toUpperCase());
          if (!dept) {
            sendJson(res, 400, { error: 'Please select a valid department for HOD login.' });
            return;
          }
          deptCode = dept.code;
        }

        if (!verifyCredentials(role, password, deptCode)) {
          sendJson(res, 401, { error: 'Invalid password for the selected role/department.' });
          return;
        }

        const user = { role, department_code: deptCode };
        const token = signSessionToken(user);
        sendJson(res, 200, { user }, { 'Set-Cookie': buildSessionCookie(token) });
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/logout') {
        sendJson(res, 200, { ok: true }, { 'Set-Cookie': buildClearSessionCookie() });
        return;
      }

      if (method === 'GET' && pathname === '/api/departments') {
        const departments = db
          .prepare('SELECT code, name FROM departments ORDER BY code')
          .all();
        sendJson(res, 200, { departments });
        return;
      }

      if (method === 'GET' && pathname === '/api/availability') {
        const date = reqUrl.searchParams.get('date') || formatToday();
        const startTime = reqUrl.searchParams.get('startTime') || '10:00';
        const endTime = reqUrl.searchParams.get('endTime') || '11:30';

        if (!isValidDateString(date)) {
          sendJson(res, 400, { error: 'Invalid date format. Use YYYY-MM-DD.' });
          return;
        }
        if (!isValidTimeRange(startTime, endTime)) {
          sendJson(res, 400, {
            error: 'Invalid time range. Start time must be before end time (HH:MM).',
          });
          return;
        }

        const result = getAllRoomsAvailability(db, {
          date,
          startTime,
          endTime,
          department: reqUrl.searchParams.get('department') || '',
          building: reqUrl.searchParams.get('building') || '',
          minCapacity: reqUrl.searchParams.get('minCapacity') || 0,
          status: reqUrl.searchParams.get('status') || '',
          q: reqUrl.searchParams.get('q') || '',
        });

        sendJson(res, 200, { date, startTime, endTime, ...result });
        return;
      }

      if (method === 'GET' && pathname === '/api/classrooms') {
        const classrooms = db
          .prepare(
            `SELECT c.*, d.name AS department_name
             FROM classrooms c
             JOIN departments d ON d.code = c.department_code
             ORDER BY c.room_number`
          )
          .all();
        sendJson(res, 200, { classrooms });
        return;
      }

      if (method === 'POST' && pathname === '/api/classrooms') {
        if (!requireRole(req, res, ['admin'])) return;
        const body = await readJsonBody(req);
        const {
          room_number,
          name,
          building,
          floor,
          department_code,
          capacity,
          room_type,
          amenities = '',
        } = body;

        if (
          !room_number ||
          !name ||
          !building ||
          !floor ||
          !department_code ||
          !capacity ||
          !room_type
        ) {
          sendJson(res, 400, { error: 'All classroom fields are required.' });
          return;
        }

        const capNum = Number(capacity);
        if (!Number.isInteger(capNum) || capNum <= 0) {
          sendJson(res, 400, { error: 'Capacity must be a positive integer.' });
          return;
        }

        try {
          const info = db
            .prepare(
              `INSERT INTO classrooms
                (room_number, name, building, floor, department_code, capacity, room_type, amenities)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              room_number.trim().toUpperCase(),
              name.trim(),
              building.trim(),
              floor.trim(),
              department_code.trim().toUpperCase(),
              capNum,
              room_type.trim(),
              amenities.trim()
            );
          const created = db
            .prepare('SELECT * FROM classrooms WHERE id = ?')
            .get(Number(info.lastInsertRowid));
          sendJson(res, 201, { classroom: created });
        } catch (err) {
          if (String(err.message).includes('UNIQUE')) {
            sendJson(res, 409, {
              error: `Classroom ${room_number} already exists.`,
            });
          } else {
            sendJson(res, 400, { error: err.message });
          }
        }
        return;
      }

      const classroomDeleteMatch = pathname.match(/^\/api\/classrooms\/(\d+)$/);
      if (method === 'DELETE' && classroomDeleteMatch) {
        if (!requireRole(req, res, ['admin'])) return;
        const id = Number(classroomDeleteMatch[1]);
        const info = db.prepare('DELETE FROM classrooms WHERE id = ?').run(id);
        if (info.changes === 0) {
          sendJson(res, 404, { error: 'Classroom not found.' });
          return;
        }
        sendJson(res, 200, { deleted: true, id });
        return;
      }

      const scheduleMatch = pathname.match(
        /^\/api\/classrooms\/(\d+)\/schedule$/
      );
      if (method === 'GET' && scheduleMatch) {
        const classroomId = Number(scheduleMatch[1]);
        const date = reqUrl.searchParams.get('date') || formatToday();
        if (!isValidDateString(date)) {
          sendJson(res, 400, { error: 'Invalid date format. Use YYYY-MM-DD.' });
          return;
        }
        const room = db
          .prepare('SELECT * FROM classrooms WHERE id = ?')
          .get(classroomId);
        if (!room) {
          sendJson(res, 404, { error: 'Classroom not found.' });
          return;
        }
        const schedule = getRoomDaySchedule(db, classroomId, date);
        sendJson(res, 200, { classroom: room, ...schedule });
        return;
      }

      if (method === 'GET' && pathname === '/api/timetables') {
        const dept = reqUrl.searchParams.get('department') || '';
        const day = reqUrl.searchParams.get('day') || '';
        const classroomId = reqUrl.searchParams.get('classroomId') || '';

        const clauses = [];
        const params = [];
        if (dept) {
          clauses.push('t.department_code = ?');
          params.push(dept);
        }
        if (day) {
          clauses.push('t.day_of_week = ?');
          params.push(day);
        }
        if (classroomId) {
          clauses.push('t.classroom_id = ?');
          params.push(Number(classroomId));
        }

        const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
        const rows = db
          .prepare(
            `SELECT t.*, c.room_number, c.name AS classroom_name, c.building
             FROM timetables t
             JOIN classrooms c ON c.id = t.classroom_id
             ${where}
             ORDER BY
               CASE t.day_of_week
                 WHEN 'Monday' THEN 1
                 WHEN 'Tuesday' THEN 2
                 WHEN 'Wednesday' THEN 3
                 WHEN 'Thursday' THEN 4
                 WHEN 'Friday' THEN 5
                 WHEN 'Saturday' THEN 6
                 ELSE 7
               END,
               t.start_time`
          )
          .all(...params);
        sendJson(res, 200, { timetables: rows });
        return;
      }

      if (method === 'POST' && pathname === '/api/timetables') {
        const session = requireRole(req, res, ['admin', 'hod']);
        if (!session) return;
        const body = await readJsonBody(req);
        const {
          classroom_id,
          department_code,
          day_of_week,
          start_time,
          end_time,
          subject_code,
          subject_name,
          faculty_name,
          semester,
        } = body;

        if (
          session.role === 'hod' &&
          String(department_code || '').trim().toUpperCase() !== session.department_code
        ) {
          sendJson(res, 403, {
            error: `HOD (${session.department_code}) can only add timetables for their own department.`,
          });
          return;
        }

        if (
          !classroom_id ||
          !department_code ||
          !day_of_week ||
          !start_time ||
          !end_time ||
          !subject_code ||
          !subject_name ||
          !faculty_name ||
          !semester
        ) {
          sendJson(res, 400, { error: 'All timetable fields are required.' });
          return;
        }
        if (!isValidTimeRange(start_time, end_time)) {
          sendJson(res, 400, {
            error: 'Start time must be before end time (HH:MM).',
          });
          return;
        }

        const overlap = db
          .prepare(
            `SELECT id, subject_code, subject_name FROM timetables
             WHERE classroom_id = ? AND day_of_week = ? AND start_time < ? AND end_time > ?`
          )
          .get(Number(classroom_id), day_of_week, end_time, start_time);

        if (overlap) {
          sendJson(res, 409, {
            error: `Timetable conflict with ${overlap.subject_code} (${overlap.subject_name}) in this room.`,
          });
          return;
        }

        const info = db
          .prepare(
            `INSERT INTO timetables
              (classroom_id, department_code, day_of_week, start_time, end_time, subject_code, subject_name, faculty_name, semester)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            Number(classroom_id),
            department_code.trim().toUpperCase(),
            day_of_week,
            start_time,
            end_time,
            subject_code.trim().toUpperCase(),
            subject_name.trim(),
            faculty_name.trim(),
            semester.trim()
          );
        const created = db
          .prepare('SELECT * FROM timetables WHERE id = ?')
          .get(Number(info.lastInsertRowid));
        sendJson(res, 201, { timetable: created });
        return;
      }

      const ttDeleteMatch = pathname.match(/^\/api\/timetables\/(\d+)$/);
      if (method === 'DELETE' && ttDeleteMatch) {
        const session = requireRole(req, res, ['admin', 'hod']);
        if (!session) return;
        const id = Number(ttDeleteMatch[1]);
        if (session.role === 'hod') {
          const entry = db.prepare('SELECT department_code FROM timetables WHERE id = ?').get(id);
          if (entry && entry.department_code !== session.department_code) {
            sendJson(res, 403, {
              error: `HOD (${session.department_code}) can only remove timetables for their own department.`,
            });
            return;
          }
        }
        const info = db.prepare('DELETE FROM timetables WHERE id = ?').run(id);
        if (info.changes === 0) {
          sendJson(res, 404, { error: 'Timetable entry not found.' });
          return;
        }
        sendJson(res, 200, { deleted: true, id });
        return;
      }

      if (method === 'GET' && pathname === '/api/bookings') {
        const status = reqUrl.searchParams.get('status') || '';
        const date = reqUrl.searchParams.get('date') || '';
        const clauses = [];
        const params = [];
        if (status) {
          clauses.push('b.status = ?');
          params.push(status);
        }
        if (date) {
          clauses.push('b.booking_date = ?');
          params.push(date);
        }
        const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
        const rows = db
          .prepare(
            `SELECT b.*, c.room_number, c.name AS classroom_name, c.building
             FROM booking_requests b
             JOIN classrooms c ON c.id = b.classroom_id
             ${where}
             ORDER BY
               CASE b.status WHEN 'pending' THEN 1 WHEN 'approved' THEN 2 ELSE 3 END,
               b.booking_date ASC,
               b.start_time ASC`
          )
          .all(...params);
        sendJson(res, 200, { bookings: rows });
        return;
      }

      if (method === 'POST' && pathname === '/api/bookings') {
        const body = await readJsonBody(req);
        const {
          classroom_id,
          requester_name,
          requester_email,
          department_code,
          event_title,
          purpose = '',
          booking_date,
          start_time,
          end_time,
        } = body;

        if (
          !classroom_id ||
          !requester_name ||
          !requester_email ||
          !department_code ||
          !event_title ||
          !booking_date ||
          !start_time ||
          !end_time
        ) {
          sendJson(res, 400, {
            error: 'Please fill in all required booking fields.',
          });
          return;
        }
        if (!isValidDateString(booking_date)) {
          sendJson(res, 400, { error: 'Invalid booking date (YYYY-MM-DD).' });
          return;
        }
        if (!isValidTimeRange(start_time, end_time)) {
          sendJson(res, 400, {
            error: 'Start time must be before end time (HH:MM).',
          });
          return;
        }

        const room = db
          .prepare('SELECT id FROM classrooms WHERE id = ?')
          .get(Number(classroom_id));
        if (!room) {
          sendJson(res, 404, { error: 'Selected classroom not found.' });
          return;
        }

        const avail = checkRoomAvailability(
          db,
          Number(classroom_id),
          booking_date,
          start_time,
          end_time
        );

        if (avail.status === 'red') {
          sendJson(res, 409, {
            error:
              'Room is already occupied (Red) during the requested date and time.',
            conflicts: avail.conflicts,
          });
          return;
        }

        const info = db
          .prepare(
            `INSERT INTO booking_requests
              (classroom_id, requester_name, requester_email, department_code, event_title, purpose, booking_date, start_time, end_time, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`
          )
          .run(
            Number(classroom_id),
            requester_name.trim(),
            requester_email.trim(),
            department_code.trim().toUpperCase(),
            event_title.trim(),
            purpose.trim(),
            booking_date,
            start_time,
            end_time
          );

        const created = db
          .prepare(
            `SELECT b.*, c.room_number, c.name AS classroom_name
             FROM booking_requests b
             JOIN classrooms c ON c.id = b.classroom_id
             WHERE b.id = ?`
          )
          .get(Number(info.lastInsertRowid));

        sendJson(res, 201, {
          booking: created,
          hadPendingOverlap: avail.status === 'yellow',
        });
        return;
      }

      const reviewMatch = pathname.match(/^\/api\/bookings\/(\d+)\/review$/);
      if (method === 'PATCH' && reviewMatch) {
        const session = requireRole(req, res, ['admin', 'hod']);
        if (!session) return;
        const bookingId = Number(reviewMatch[1]);
        const body = await readJsonBody(req);
        const { decision, admin_remarks = '' } = body;

        if (!['approved', 'rejected'].includes(decision)) {
          sendJson(res, 400, {
            error: "Decision must be either 'approved' or 'rejected'.",
          });
          return;
        }

        const existing = db
          .prepare(
            `SELECT b.*, c.department_code AS room_department_code
             FROM booking_requests b
             JOIN classrooms c ON c.id = b.classroom_id
             WHERE b.id = ?`
          )
          .get(bookingId);
        if (!existing) {
          sendJson(res, 404, { error: 'Booking request not found.' });
          return;
        }

        if (
          session.role === 'hod' &&
          existing.room_department_code !== session.department_code
        ) {
          sendJson(res, 403, {
            error: `HOD (${session.department_code}) can only review requests for ${session.department_code} classrooms.`,
          });
          return;
        }

        if (decision === 'approved') {
          const avail = checkRoomAvailability(
            db,
            existing.classroom_id,
            existing.booking_date,
            existing.start_time,
            existing.end_time,
            bookingId
          );
          if (avail.status === 'red') {
            sendJson(res, 409, {
              error:
                'Cannot approve: room is already occupied by a timetable or another approved booking.',
              conflicts: avail.conflicts,
            });
            return;
          }
        }

        db.prepare(
          `UPDATE booking_requests
           SET status = ?, admin_remarks = ?, reviewed_at = datetime('now')
           WHERE id = ?`
        ).run(decision, admin_remarks.trim(), bookingId);

        const updated = db
          .prepare(
            `SELECT b.*, c.room_number, c.name AS classroom_name
             FROM booking_requests b
             JOIN classrooms c ON c.id = b.classroom_id
             WHERE b.id = ?`
          )
          .get(bookingId);

        sendJson(res, 200, { booking: updated });
        return;
      }

      sendJson(res, 404, { error: 'API endpoint not found' });
    } catch (err) {
      sendJson(res, 500, { error: err.message || 'Internal server error' });
    }
  });

  return { server, db };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  const port = Number(process.env.PORT) || 3000;
  const { server } = createAppServer();
  server.listen(port, () => {
    console.log(`Campus Space running at http://localhost:${port}`);
  });
}
