import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../src/server.js';

async function loginAs(baseUrl, role, password, department_code = '') {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role, password, department_code }),
  });
  const setCookie = res.headers.get('set-cookie') || '';
  const cookie = setCookie.split(';')[0];
  return { res, cookie, data: await res.json() };
}

describe('Campus Space API, Availability & Role Auth', () => {
  let server;
  let db;
  let baseUrl;

  before(async () => {
    const app = createAppServer({ dbPath: ':memory:' });
    server = app.server;
    db = app.db;
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });

  it('serves the frontend HTML at / and health check at /api/health', async () => {
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /Campus Space/);

    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);

    const hodLoginRes = await fetch(`${baseUrl}/hod-login`);
    assert.equal(hodLoginRes.status, 200);
    const hodLoginHtml = await hodLoginRes.text();
    assert.match(hodLoginHtml, /Department HOD Sign In/);

    const loginRes = await fetch(`${baseUrl}/login`);
    assert.equal(loginRes.status, 200);
    const loginHtml = await loginRes.text();
    assert.match(loginHtml, /Sign In to Campus Space/);
  });

  it('enforces 2 different passwords for HOD and Admin and blocks unauthenticated management actions', async () => {
    // Unauthenticated classroom creation must fail with 401
    const unauthRoom = await fetch(`${baseUrl}/api/classrooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        room_number: 'XX-999',
        name: 'Blocked Room',
        building: 'Block X',
        floor: '1st',
        department_code: 'CSE',
        capacity: 30,
        room_type: 'Lab',
      }),
    });
    assert.equal(unauthRoom.status, 401);

    // Using Admin password for HOD must fail
    const badHod = await loginAs(baseUrl, 'hod', 'Admin@Campus2026', 'CSE');
    assert.equal(badHod.res.status, 401);

    // Using CSE HOD password for ISE must fail
    const crossDeptHod = await loginAs(baseUrl, 'hod', 'HodCse@2026', 'ISE');
    assert.equal(crossDeptHod.res.status, 401);

    // Using HOD password for Admin must fail
    const badAdmin = await loginAs(baseUrl, 'admin', 'HodCse@2026');
    assert.equal(badAdmin.res.status, 401);
  });

  it('detects Green/Red/Yellow statuses and allows HOD (for own dept) to approve bookings', async () => {
    const monday = '2026-12-14';

    const morningRes = await fetch(
      `${baseUrl}/api/availability?date=${monday}&startTime=09:00&endTime=10:00`
    );
    assert.equal(morningRes.status, 200);
    const morning = await morningRes.json();

    const cs101 = morning.rooms.find((r) => r.room_number === 'CS-101');
    const cv103 = morning.rooms.find((r) => r.room_number === 'CV-103');
    assert.equal(cs101.availability.status, 'red');
    assert.equal(cv103.availability.status, 'green');

    // Public user submits a booking request without logging in -> Yellow
    const createRes = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        classroom_id: cv103.id,
        requester_name: 'Test Student',
        requester_email: 'student@campus.edu',
        department_code: 'CIVIL',
        event_title: 'CAD Workshop',
        purpose: 'Student club session',
        booking_date: monday,
        start_time: '09:00',
        end_time: '10:00',
      }),
    });
    assert.equal(createRes.status, 201);
    const { booking } = await createRes.json();
    assert.equal(booking.status, 'pending');

    const afterReqRes = await fetch(
      `${baseUrl}/api/availability?date=${monday}&startTime=09:00&endTime=10:00`
    );
    const afterReq = await afterReqRes.json();
    const cv103After = afterReq.rooms.find((r) => r.room_number === 'CV-103');
    assert.equal(cv103After.availability.status, 'yellow');

    // CSE HOD cannot approve a CIVIL classroom booking (403)
    const cseHod = await loginAs(baseUrl, 'hod', 'HodCse@2026', 'CSE');
    assert.equal(cseHod.res.status, 200);
    const forbiddenApprove = await fetch(
      `${baseUrl}/api/bookings/${booking.id}/review`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cseHod.cookie,
        },
        body: JSON.stringify({ decision: 'approved' }),
      }
    );
    assert.equal(forbiddenApprove.status, 403);

    // CIVIL HOD can approve the CIVIL classroom booking -> Red
    const civilHod = await loginAs(baseUrl, 'hod', 'HodCivil@2026', 'CIVIL');
    assert.equal(civilHod.res.status, 200);
    const approveRes = await fetch(
      `${baseUrl}/api/bookings/${booking.id}/review`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: civilHod.cookie,
        },
        body: JSON.stringify({
          decision: 'approved',
          admin_remarks: 'Approved by CIVIL HOD',
        }),
      }
    );
    assert.equal(approveRes.status, 200);

    const afterApproveRes = await fetch(
      `${baseUrl}/api/availability?date=${monday}&startTime=09:00&endTime=10:00`
    );
    const afterApprove = await afterApproveRes.json();
    const cv103Approved = afterApprove.rooms.find(
      (r) => r.room_number === 'CV-103'
    );
    assert.equal(cv103Approved.availability.status, 'red');

    // Attempting to book an occupied (Red) room must be rejected with 409
    const conflictRes = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        classroom_id: cv103.id,
        requester_name: 'Another User',
        requester_email: 'other@campus.edu',
        department_code: 'CSE',
        event_title: 'Conflicting Event',
        booking_date: monday,
        start_time: '09:30',
        end_time: '10:30',
      }),
    });
    assert.equal(conflictRes.status, 409);
  });

  it('allows Admin (but not HOD) to create classrooms and manages timetable conflicts', async () => {
    const hod = await loginAs(baseUrl, 'hod', 'HodCse@2026', 'CSE');
    const hodRoomRes = await fetch(`${baseUrl}/api/classrooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: hod.cookie },
      body: JSON.stringify({
        room_number: 'CS-404',
        name: 'Distributed Systems Lab',
        building: 'Academic Block A',
        floor: '4th Floor',
        department_code: 'CSE',
        capacity: 48,
        room_type: 'Lab',
      }),
    });
    assert.equal(hodRoomRes.status, 403);

    const admin = await loginAs(baseUrl, 'admin', 'Admin@Campus2026');
    assert.equal(admin.res.status, 200);

    const roomRes = await fetch(`${baseUrl}/api/classrooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
      body: JSON.stringify({
        room_number: 'CS-404',
        name: 'Distributed Systems Lab',
        building: 'Academic Block A',
        floor: '4th Floor',
        department_code: 'CSE',
        capacity: 48,
        room_type: 'Lab',
        amenities: 'Computers,Projector,AC',
      }),
    });
    assert.equal(roomRes.status, 201);
    const { classroom } = await roomRes.json();

    const ttRes = await fetch(`${baseUrl}/api/timetables`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
      body: JSON.stringify({
        classroom_id: classroom.id,
        department_code: 'CSE',
        day_of_week: 'Friday',
        start_time: '10:00',
        end_time: '11:30',
        subject_code: 'CS801',
        subject_name: 'Distributed Computing',
        faculty_name: 'Dr. R. Iyer',
        semester: 'Sem 8',
      }),
    });
    assert.equal(ttRes.status, 201);

    // Overlapping timetable slot should return 409
    const ttConflict = await fetch(`${baseUrl}/api/timetables`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
      body: JSON.stringify({
        classroom_id: classroom.id,
        department_code: 'CSE',
        day_of_week: 'Friday',
        start_time: '11:00',
        end_time: '12:00',
        subject_code: 'CS802',
        subject_name: 'Cloud Native',
        faculty_name: 'Prof. K. Das',
        semester: 'Sem 8',
      }),
    });
    assert.equal(ttConflict.status, 409);
  });

  it('includes SVIT ISE V Sem-B timetable (B205, C103, C104, C002) in availability checks', async () => {
    // 2026-12-14 is Monday: B205 has BCS515B (AI) 08:30-09:25 (Red), free during Lunch 12:30-13:25 (Green)
    const monMorning = await fetch(
      `${baseUrl}/api/availability?date=2026-12-14&startTime=08:30&endTime=09:25&department=ISE`
    );
    const monMorningData = await monMorning.json();
    const b205Morning = monMorningData.rooms.find((r) => r.room_number === 'B205');
    assert.equal(b205Morning.availability.status, 'red');
    assert.match(b205Morning.availability.conflicts[0].title, /BCS515B/);

    const monLunch = await fetch(
      `${baseUrl}/api/availability?date=2026-12-14&startTime=12:30&endTime=13:25&department=ISE`
    );
    const monLunchData = await monLunch.json();
    const b205Lunch = monLunchData.rooms.find((r) => r.room_number === 'B205');
    assert.equal(b205Lunch.availability.status, 'green');

    // 2026-12-15 is Tuesday: C103 & C104 have DV Lab 10:40-12:30 (Red)
    const tueLab = await fetch(
      `${baseUrl}/api/availability?date=2026-12-15&startTime=10:40&endTime=12:30&department=ISE`
    );
    const tueLabData = await tueLab.json();
    assert.equal(
      tueLabData.rooms.find((r) => r.room_number === 'C103').availability.status,
      'red'
    );
    assert.equal(
      tueLabData.rooms.find((r) => r.room_number === 'C104').availability.status,
      'red'
    );
  });
});
