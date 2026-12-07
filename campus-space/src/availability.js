const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidDateString(dateStr) {
  if (!DATE_RE.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function isValidTimeString(timeStr) {
  return TIME_RE.test(timeStr);
}

export function isValidTimeRange(startTime, endTime) {
  return (
    isValidTimeString(startTime) &&
    isValidTimeString(endTime) &&
    startTime < endTime
  );
}

export function getDayOfWeek(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return WEEKDAYS[dt.getUTCDay()];
}

export function timesOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && aEnd > bStart;
}

/**
 * Evaluates availability for a single classroom on a given date and time range.
 * Color-coded status:
 *   - 'red': Occupied by department timetable or an approved booking
 *   - 'yellow': Pending booking request(s) exist (not otherwise occupied)
 *   - 'green': Available
 */
export function checkRoomAvailability(
  db,
  classroomId,
  date,
  startTime,
  endTime,
  excludeBookingId = null
) {
  const dayOfWeek = getDayOfWeek(date);

  const timetableConflicts = db
    .prepare(
      `SELECT id, department_code, start_time, end_time, subject_code, subject_name, faculty_name, semester
       FROM timetables
       WHERE classroom_id = ? AND day_of_week = ? AND start_time < ? AND end_time > ?
       ORDER BY start_time`
    )
    .all(classroomId, dayOfWeek, endTime, startTime);

  const bookingConflicts = db
    .prepare(
      `SELECT id, requester_name, department_code, event_title, start_time, end_time, status
       FROM booking_requests
       WHERE classroom_id = ? AND booking_date = ? AND status IN ('approved', 'pending')
         AND start_time < ? AND end_time > ?
         AND (? IS NULL OR id != ?)
       ORDER BY start_time`
    )
    .all(
      classroomId,
      date,
      endTime,
      startTime,
      excludeBookingId,
      excludeBookingId
    );

  const approvedBookings = bookingConflicts.filter(
    (b) => b.status === 'approved'
  );
  const pendingBookings = bookingConflicts.filter(
    (b) => b.status === 'pending'
  );

  const conflicts = [
    ...timetableConflicts.map((t) => ({
      source: 'timetable',
      status: 'red',
      title: `${t.subject_code}: ${t.subject_name}`,
      detail: `${t.department_code} (${t.semester}) • ${t.faculty_name}`,
      startTime: t.start_time,
      endTime: t.end_time,
    })),
    ...approvedBookings.map((b) => ({
      source: 'approved_booking',
      status: 'red',
      title: b.event_title,
      detail: `Approved • ${b.requester_name} (${b.department_code})`,
      startTime: b.start_time,
      endTime: b.end_time,
    })),
    ...pendingBookings.map((b) => ({
      source: 'pending_booking',
      status: 'yellow',
      title: b.event_title,
      detail: `Pending Approval • ${b.requester_name} (${b.department_code})`,
      startTime: b.start_time,
      endTime: b.end_time,
    })),
  ];

  let status = 'green';
  let statusLabel = 'Available';
  if (timetableConflicts.length > 0 || approvedBookings.length > 0) {
    status = 'red';
    statusLabel = 'Occupied';
  } else if (pendingBookings.length > 0) {
    status = 'yellow';
    statusLabel = 'Pending Request';
  }

  return { status, statusLabel, dayOfWeek, conflicts };
}

/**
 * Returns all classrooms matching optional filters along with their computed
 * Green/Red/Yellow availability status and summary counts.
 */
export function getAllRoomsAvailability(db, filters) {
  const {
    date,
    startTime,
    endTime,
    department = '',
    building = '',
    minCapacity = 0,
    status: statusFilter = '',
    q = '',
  } = filters;

  const rooms = db
    .prepare(
      `SELECT c.*, d.name AS department_name
       FROM classrooms c
       JOIN departments d ON d.code = c.department_code
       ORDER BY c.room_number`
    )
    .all();

  const searchLower = q.trim().toLowerCase();
  const minCap = Number(minCapacity) || 0;

  const evaluated = rooms
    .filter((room) => {
      if (department && room.department_code !== department) return false;
      if (building && room.building !== building) return false;
      if (minCap > 0 && room.capacity < minCap) return false;
      if (searchLower) {
        const hay =
          `${room.room_number} ${room.name} ${room.building} ${room.room_type} ${room.amenities} ${room.department_code}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    })
    .map((room) => {
      const avail = checkRoomAvailability(db, room.id, date, startTime, endTime);
      const { items: daySlots } = getRoomDaySchedule(db, room.id, date);
      return {
        ...room,
        amenitiesList: room.amenities
          ? room.amenities.split(',').map((s) => s.trim()).filter(Boolean)
          : [],
        availability: avail,
        daySlots,
      };
    });

  const summary = {
    total: evaluated.length,
    green: evaluated.filter((r) => r.availability.status === 'green').length,
    red: evaluated.filter((r) => r.availability.status === 'red').length,
    yellow: evaluated.filter((r) => r.availability.status === 'yellow').length,
  };

  const filteredRooms = statusFilter
    ? evaluated.filter((r) => r.availability.status === statusFilter)
    : evaluated;

  return { summary, rooms: filteredRooms };
}

/**
 * Returns the full day schedule (timetable + bookings) for a specific classroom.
 */
export function getRoomDaySchedule(db, classroomId, date) {
  const dayOfWeek = getDayOfWeek(date);

  const timetable = db
    .prepare(
      `SELECT id, department_code, day_of_week, start_time, end_time, subject_code, subject_name, faculty_name, semester
       FROM timetables
       WHERE classroom_id = ? AND day_of_week = ?
       ORDER BY start_time`
    )
    .all(classroomId, dayOfWeek)
    .map((t) => ({
      type: 'timetable',
      status: 'red',
      startTime: t.start_time,
      endTime: t.end_time,
      title: `${t.subject_code} — ${t.subject_name}`,
      subtitle: `${t.department_code} • ${t.semester} • ${t.faculty_name}`,
    }));

  const bookings = db
    .prepare(
      `SELECT id, requester_name, department_code, event_title, purpose, start_time, end_time, status
       FROM booking_requests
       WHERE classroom_id = ? AND booking_date = ? AND status IN ('approved', 'pending')
       ORDER BY start_time`
    )
    .all(classroomId, date)
    .map((b) => ({
      type: 'booking',
      status: b.status === 'approved' ? 'red' : 'yellow',
      startTime: b.start_time,
      endTime: b.end_time,
      title: b.event_title,
      subtitle: `${b.status === 'approved' ? 'Approved' : 'Pending'} • ${b.requester_name} (${b.department_code})`,
    }));

  const items = [...timetable, ...bookings].sort((a, b) =>
    a.startTime.localeCompare(b.startTime)
  );

  return { dayOfWeek, date, items };
}
