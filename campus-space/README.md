# Campus Space

A web-based classroom availability checking and booking management application for college campuses.

## Features

- **Centralized Classroom & Timetable Registry**: Stores classroom metadata (room number, building, floor, department, capacity, room type, amenities) and department-wise weekly timetables in SQLite (`node:sqlite`).
- **Automated Availability Engine**: Compares requested date and time slots against recurring department timetables and approved/pending booking requests.
- **Color-Coded Status System**:
  - **Green**: Available
  - **Red**: Occupied (department timetable or approved booking)
  - **Yellow**: Pending booking request
- **User & Role-Based Workflows**:
  - **Public Users (Students / Faculty)**: No login required — check real-time room availability, inspect day schedules, browse department-wise timetables, and submit booking requests.
  - **HOD Login** (default password: `Hod@Campus2026`, or `HOD_PASSWORD` env var): Review/approve/reject booking requests for their department's classrooms and manage their department's timetable slots.
  - **Admin Login** (default password: `Admin@Campus2026`, or `ADMIN_PASSWORD` env var): Full access to review all booking requests, add/remove classrooms, and manage all department timetable slots.

## Getting Started

Requires **Node.js 22+** (uses built-in `node:sqlite`, `node:http`, and `node:test` with zero external npm dependencies).

```bash
npm start
```

Then open `http://localhost:3000` in your browser.

## Running Tests

```bash
npm test
```
