import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Opens (or creates) the SQLite database, initializes tables, and seeds sample
 * campus data when the database is empty.
 * @param {string} [dbPath] - File path or ':memory:' for in-memory testing.
 * @returns {DatabaseSync}
 */
export function initDatabase(dbPath) {
  const targetPath =
    dbPath || path.join(process.cwd(), 'data', 'campus-space.db');

  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS departments (
      code TEXT PRIMARY KEY,
      name TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS classrooms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_number TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      building TEXT NOT NULL,
      floor TEXT NOT NULL,
      department_code TEXT NOT NULL REFERENCES departments(code) ON UPDATE CASCADE,
      capacity INTEGER NOT NULL CHECK (capacity > 0),
      room_type TEXT NOT NULL,
      amenities TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS timetables (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      classroom_id INTEGER NOT NULL REFERENCES classrooms(id) ON DELETE CASCADE,
      department_code TEXT NOT NULL REFERENCES departments(code) ON UPDATE CASCADE,
      day_of_week TEXT NOT NULL CHECK (
        day_of_week IN ('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday')
      ),
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      subject_code TEXT NOT NULL,
      subject_name TEXT NOT NULL,
      faculty_name TEXT NOT NULL,
      semester TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS booking_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      classroom_id INTEGER NOT NULL REFERENCES classrooms(id) ON DELETE CASCADE,
      requester_name TEXT NOT NULL,
      requester_email TEXT NOT NULL,
      department_code TEXT NOT NULL REFERENCES departments(code) ON UPDATE CASCADE,
      event_title TEXT NOT NULL,
      purpose TEXT NOT NULL DEFAULT '',
      booking_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
      admin_remarks TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      reviewed_at TEXT
    );
  `);

  seedIfEmpty(db);
  seedIse5BTimetable(db);
  return db;
}

function formatLocalDate(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function seedIfEmpty(db) {
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM departments').get();
  if (countRow.count > 0) return;

  const insertDept = db.prepare(
    'INSERT INTO departments (code, name) VALUES (?, ?)'
  );
  const departments = [
    ['CSE', 'Computer Science & Engineering'],
    ['ECE', 'Electronics & Communication'],
    ['ME', 'Mechanical Engineering'],
    ['CIVIL', 'Civil Engineering'],
    ['MBA', 'Management Studies'],
  ];
  for (const [code, name] of departments) {
    insertDept.run(code, name);
  }

  const insertRoom = db.prepare(`
    INSERT INTO classrooms
      (room_number, name, building, floor, department_code, capacity, room_type, amenities)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const classrooms = [
    ['CS-101', 'Turing Lecture Hall', 'Academic Block A', '1st Floor', 'CSE', 70, 'Lecture Hall', 'Projector,AC,Smart Board,Audio System'],
    ['CS-102', 'Ada Lovelace Lab', 'Academic Block A', '1st Floor', 'CSE', 45, 'Lab', 'Computers,Projector,AC,High-Speed LAN'],
    ['CS-204', 'AI & Data Seminar Room', 'Academic Block A', '2nd Floor', 'CSE', 40, 'Seminar Hall', 'Smart Board,AC,Video Conferencing'],
    ['EC-101', 'Maxwell Lecture Hall', 'Academic Block B', '1st Floor', 'ECE', 65, 'Lecture Hall', 'Projector,AC,Whiteboard'],
    ['EC-202', 'VLSI & Embedded Lab', 'Academic Block B', '2nd Floor', 'ECE', 35, 'Lab', 'Oscilloscopes,AC,Projector'],
    ['ME-105', 'Thermodynamics Studio', 'Engineering Wing', '1st Floor', 'ME', 60, 'Lecture Hall', 'Projector,Drafting Tables,Whiteboard'],
    ['ME-201', 'CAD/CAM Design Lab', 'Engineering Wing', '2nd Floor', 'ME', 40, 'Lab', 'Workstations,Projector,AC'],
    ['CV-103', 'Structural Mechanics Hall', 'Civil Block', '1st Floor', 'CIVIL', 55, 'Lecture Hall', 'Projector,Whiteboard'],
    ['MB-301', 'Executive Case Room', 'Management Center', '3rd Floor', 'MBA', 50, 'Smart Classroom', 'Smart Board,AC,Audio System,Tiered Seating'],
    ['AUD-01', 'Campus Innovation Auditorium', 'Central Complex', 'Ground Floor', 'CSE', 180, 'Seminar Hall', 'Stage Audio,Dual Projectors,AC,Recording'],
  ];

  const roomIdByNumber = new Map();
  for (const room of classrooms) {
    const info = insertRoom.run(...room);
    roomIdByNumber.set(room[0], Number(info.lastInsertRowid));
  }

  const insertTimetable = db.prepare(`
    INSERT INTO timetables
      (classroom_id, department_code, day_of_week, start_time, end_time, subject_code, subject_name, faculty_name, semester)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const timetableEntries = [
    ['CS-101', 'CSE', 'Monday', '09:00', '10:30', 'CS401', 'Operating Systems', 'Dr. A. Sharma', 'Sem 4'],
    ['CS-101', 'CSE', 'Monday', '11:00', '12:30', 'CS402', 'Database Management', 'Prof. R. Verma', 'Sem 4'],
    ['CS-102', 'CSE', 'Monday', '10:00', '12:00', 'CS405L', 'DBMS Lab', 'Prof. R. Verma', 'Sem 4'],
    ['EC-101', 'ECE', 'Monday', '09:00', '10:30', 'EC301', 'Digital Signal Processing', 'Dr. K. Nair', 'Sem 5'],
    ['ME-105', 'ME', 'Monday', '14:00', '15:30', 'ME304', 'Fluid Mechanics', 'Prof. S. Kulkarni', 'Sem 5'],
    ['MB-301', 'MBA', 'Monday', '10:00', '11:30', 'MB201', 'Corporate Finance', 'Dr. P. Iyer', 'Sem 2'],
    ['CS-101', 'CSE', 'Tuesday', '09:00', '10:30', 'CS501', 'Computer Networks', 'Dr. M. Rao', 'Sem 6'],
    ['CS-204', 'CSE', 'Tuesday', '14:00', '15:30', 'CS601', 'Machine Learning', 'Dr. N. Gupta', 'Sem 6'],
    ['EC-202', 'ECE', 'Tuesday', '10:00', '12:00', 'EC402L', 'VLSI Design Lab', 'Prof. V. Joshi', 'Sem 6'],
    ['CV-103', 'CIVIL', 'Wednesday', '09:00', '10:30', 'CV301', 'Structural Analysis', 'Dr. T. Reddy', 'Sem 5'],
    ['CS-101', 'CSE', 'Wednesday', '10:00', '11:30', 'CS401', 'Operating Systems', 'Dr. A. Sharma', 'Sem 4'],
    ['ME-201', 'ME', 'Thursday', '10:00', '12:00', 'ME401L', 'CAD Simulation Lab', 'Prof. D. Patel', 'Sem 6'],
    ['MB-301', 'MBA', 'Friday', '09:30', '11:00', 'MB302', 'Strategic Management', 'Dr. P. Iyer', 'Sem 4'],
    ['CS-101', 'CSE', 'Friday', '14:00', '15:30', 'CS502', 'Software Engineering', 'Prof. R. Verma', 'Sem 6'],
  ];

  // Also ensure the current day of week has a couple of timetable slots so today's view shows occupied rooms
  const todayName = new Date().toLocaleDateString('en-US', { weekday: 'long' });
  if (weekdays.includes(todayName)) {
    timetableEntries.push(
      ['CS-101', 'CSE', todayName, '10:00', '11:30', 'CS401', 'Operating Systems', 'Dr. A. Sharma', 'Sem 4'],
      ['EC-101', 'ECE', todayName, '10:00', '11:30', 'EC301', 'Digital Signal Processing', 'Dr. K. Nair', 'Sem 5'],
      ['ME-105', 'ME', todayName, '14:00', '15:30', 'ME304', 'Fluid Mechanics', 'Prof. S. Kulkarni', 'Sem 5']
    );
  }

  for (const [roomNum, dept, day, start, end, code, subj, fac, sem] of timetableEntries) {
    const roomId = roomIdByNumber.get(roomNum);
    if (roomId) {
      insertTimetable.run(roomId, dept, day, start, end, code, subj, fac, sem);
    }
  }

  const today = formatLocalDate(0);
  const tomorrow = formatLocalDate(1);

  const insertBooking = db.prepare(`
    INSERT INTO booking_requests
      (classroom_id, requester_name, requester_email, department_code, event_title, purpose, booking_date, start_time, end_time, status, admin_remarks, reviewed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const bookings = [
    [
      roomIdByNumber.get('CS-204'),
      'Ananya Krishnan',
      'ananya.k@campus.edu',
      'CSE',
      'ACM Coding Club Orientation',
      'Introductory workshop for first-year students on competitive programming.',
      today,
      '10:00',
      '11:30',
      'pending',
      '',
      null,
    ],
    [
      roomIdByNumber.get('MB-301'),
      'Rohan Mehta',
      'rohan.m@campus.edu',
      'MBA',
      'Entrepreneurship Pitch Practice',
      'Student startup pitch rehearsal before regional finals.',
      today,
      '10:00',
      '11:30',
      'approved',
      'Approved by Dean Office.',
      new Date().toISOString(),
    ],
    [
      roomIdByNumber.get('AUD-01'),
      'Prof. Kavita Rao',
      'kavita.rao@campus.edu',
      'ECE',
      'National Robotics Symposium',
      'Keynote session and live robotics demo.',
      today,
      '10:00',
      '12:00',
      'pending',
      '',
      null,
    ],
    [
      roomIdByNumber.get('CS-102'),
      'Vikram Desai',
      'vikram.d@campus.edu',
      'CSE',
      'Open Source Hackathon Prep',
      'Team formation and Git workflow briefing.',
      tomorrow,
      '14:00',
      '16:00',
      'pending',
      '',
      null,
    ],
  ];

  for (const b of bookings) {
    insertBooking.run(...b);
  }
}

function seedIse5BTimetable(db) {
  const existingDept = db
    .prepare('SELECT code FROM departments WHERE code = ?')
    .get('ISE');
  if (!existingDept) {
    db.prepare('INSERT INTO departments (code, name) VALUES (?, ?)').run(
      'ISE',
      'Information Science & Engineering'
    );
  }

  const existingIseTt = db
    .prepare('SELECT COUNT(*) AS count FROM timetables WHERE department_code = ?')
    .get('ISE');
  if (existingIseTt.count > 0) return;

  const upsertRoom = db.prepare(`
    INSERT INTO classrooms
      (room_number, name, building, floor, department_code, capacity, room_type, amenities)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(room_number) DO NOTHING
  `);

  const iseRooms = [
    ['B205', 'ISE V Sem-B Lecture Hall', 'Block B', '2nd Floor', 'ISE', 70, 'Lecture Hall', 'Projector,Whiteboard,Audio System'],
    ['C103', 'Data Visualization Lab B1', 'Block C', '1st Floor', 'ISE', 35, 'Lab', 'Computers,Projector,AC'],
    ['C104', 'Data Visualization Lab B2', 'Block C', '1st Floor', 'ISE', 35, 'Lab', 'Computers,Projector,AC'],
    ['C002', 'Computer Networks Lab', 'Block C', 'Ground Floor', 'ISE', 40, 'Lab', 'Computers,Networking Rack,Projector,AC'],
  ];

  for (const r of iseRooms) {
    upsertRoom.run(...r);
  }

  const getRoomId = db.prepare('SELECT id FROM classrooms WHERE room_number = ?');
  const roomIds = {
    B205: getRoomId.get('B205').id,
    C103: getRoomId.get('C103').id,
    C104: getRoomId.get('C104').id,
    C002: getRoomId.get('C002').id,
  };

  const insertTt = db.prepare(`
    INSERT INTO timetables
      (classroom_id, department_code, day_of_week, start_time, end_time, subject_code, subject_name, faculty_name, semester)
    VALUES (?, 'ISE', ?, ?, ?, ?, ?, ?, 'Sem 5 - B')
  `);

  const entries = [
    // Monday
    [roomIds.B205, 'Monday', '08:30', '09:25', 'BCS515B', 'Artificial Intelligence', 'Dr. Priya Arundhati'],
    [roomIds.B205, 'Monday', '09:25', '10:20', 'BCS503', 'Theory of Computation', 'Dr. Vrinda Shetty'],
    [roomIds.B205, 'Monday', '10:40', '12:30', 'CLUB', 'Club Activities', 'Dept. Faculty'],
    [roomIds.B205, 'Monday', '13:25', '14:20', 'BCS502', 'Computer Networks', 'Prof. Vidya H A'],
    [roomIds.B205, 'Monday', '14:20', '15:15', 'BRMK557', 'Research Methodology & IPR', 'Prof. Thanuja M'],
    [roomIds.B205, 'Monday', '15:15', '16:05', 'REM', 'Remedial Class', 'Dept. Faculty'],

    // Tuesday
    [roomIds.B205, 'Tuesday', '08:30', '09:25', 'BCS501', 'Software Engineering & Project Management', 'Prof. Navya B R'],
    [roomIds.B205, 'Tuesday', '09:25', '10:20', 'BCS503', 'Theory of Computation', 'Dr. Vrinda Shetty'],
    [roomIds.C103, 'Tuesday', '10:40', '12:30', 'BAIL504', 'Data Visualization Lab (Batch B1)', 'Prof. Divyamani M K / Prof. Radha R'],
    [roomIds.C104, 'Tuesday', '10:40', '12:30', 'BAIL504', 'Data Visualization Lab (Batch B2)', 'Prof. Navya B R / Prof. Thanuja M'],
    [roomIds.B205, 'Tuesday', '13:25', '15:15', 'BIS586', 'Mini Project', 'Prof. Vidya H A / Prof. Divyamani M K'],
    [roomIds.B205, 'Tuesday', '15:15', '16:05', 'PROC', 'Proctorship', 'Dr. Priya Arundhati / Prof. Pratibha Pujari'],

    // Wednesday
    [roomIds.B205, 'Wednesday', '08:30', '09:25', 'BCS503', 'Theory of Computation', 'Dr. Vrinda Shetty'],
    [roomIds.B205, 'Wednesday', '09:25', '10:20', 'BCS501', 'Software Engineering & Project Management', 'Prof. Navya B R'],
    [roomIds.C002, 'Wednesday', '10:40', '12:30', 'BCS502', 'CN Lab', 'Prof. Vidya H A / Dr. Priya Arundhati / Prof. Deepa Pattan'],
    [roomIds.B205, 'Wednesday', '13:25', '14:20', 'APT', 'Aptitude', 'Training & Placement'],
    [roomIds.B205, 'Wednesday', '14:20', '15:15', 'BRMK557', 'Research Methodology & IPR', 'Prof. Thanuja M'],
    [roomIds.B205, 'Wednesday', '15:15', '16:05', 'BCS508', 'Environmental Studies & E-waste Management', 'Dr. Anil Kumar K V'],

    // Thursday
    [roomIds.B205, 'Thursday', '08:30', '09:25', 'BCS502', 'Computer Networks', 'Prof. Vidya H A'],
    [roomIds.B205, 'Thursday', '09:25', '10:20', 'BCS503', 'Theory of Computation', 'Dr. Vrinda Shetty'],
    [roomIds.B205, 'Thursday', '10:40', '11:35', 'BCS515B', 'Artificial Intelligence', 'Dr. Priya Arundhati'],
    [roomIds.B205, 'Thursday', '11:35', '12:30', 'BRMK557', 'Research Methodology & IPR', 'Prof. Thanuja M'],
    [roomIds.B205, 'Thursday', '13:25', '14:20', 'APT', 'Aptitude', 'Training & Placement'],
    [roomIds.B205, 'Thursday', '14:20', '16:05', 'BIS586', 'Mini Project', 'Prof. Vidya H A / Prof. Divyamani M K'],

    // Friday
    [roomIds.B205, 'Friday', '08:30', '09:25', 'BCS501', 'Software Engineering & Project Management', 'Prof. Navya B R'],
    [roomIds.B205, 'Friday', '09:25', '10:20', 'BCS503', 'Theory of Computation', 'Dr. Vrinda Shetty'],
    [roomIds.B205, 'Friday', '10:40', '11:35', 'BCS502', 'Computer Networks', 'Prof. Vidya H A'],
    [roomIds.B205, 'Friday', '11:35', '12:30', 'BRMK557', 'Research Methodology & IPR', 'Prof. Thanuja M'],
    [roomIds.B205, 'Friday', '13:25', '14:20', 'BCS508', 'Environmental Studies & E-waste Management', 'Dr. Anil Kumar K V'],
    [roomIds.B205, 'Friday', '14:20', '15:15', 'BCS515B', 'Artificial Intelligence', 'Dr. Priya Arundhati'],
    [roomIds.B205, 'Friday', '15:15', '16:05', 'LIB', 'Library', 'Prof. Pratibha Pujari'],

    // Saturday
    [roomIds.B205, 'Saturday', '08:30', '10:20', 'BNSK559', 'National Service Scheme (NSS)', 'Prof. Daniel D'],
    [roomIds.B205, 'Saturday', '10:40', '12:30', 'BYOK559', 'Yoga', 'Dr. Priya Arundhati'],
    [roomIds.B205, 'Saturday', '13:25', '16:05', 'BPEK559', 'Physical Education (Sports & Athletics)', 'Prof. Deepa Pattan'],
  ];

  for (const e of entries) {
    insertTt.run(...e);
  }
}
