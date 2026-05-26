const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const sqlite3 = require("sqlite3").verbose();
const bcrypt = require("bcryptjs");

const QRCode = require("qrcode");

const app = express();

app.disable("etag");
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: "10mb" }));
app.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  next();
});

app.use((req, res, next) => {
  if (req.url === "/" || req.url.endsWith(".html") || req.url.endsWith(".js") || req.url.endsWith(".css")) {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
  }
  next();
});


app.get("/api/qr", async (req, res) => {
  try {
    const text = String(req.query.text || req.query.data || "").trim();
    if (!text) {
      return res.status(400).send("Missing QR text");
    }

    const svg = await QRCode.toString(text, {
      type: "svg",
      width: 280,
      margin: 2,
      errorCorrectionLevel: "M",
      color: { dark: "#000000", light: "#ffffff" }
    });

    res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.send(svg);
  } catch (err) {
    console.error("QR generation error:", err);
    res.status(500).send("QR generation failed");
  }
});

app.use(express.static("public", { etag: false, maxAge: 0 }));

const dataDir = path.join(__dirname, "data");
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir);

const dbPath = path.join(dataDir, "fitness.db");
const db = new sqlite3.Database(dbPath);

function clean(v) {
  return String(v || "").trim();
}

function uuid() {
  return crypto.randomUUID();
}

function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
}

function all(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, function (err, rows) {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
}

function get(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, function (err, row) {
      if (err) reject(err);
      else resolve(row || null);
    });
  });
}

async function initDb() {
  await run(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role TEXT NOT NULL,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS appointments (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT,
      trainer TEXT NOT NULL,
      type TEXT DEFAULT 'individual',
      groupName TEXT,
      date TEXT NOT NULL,
      time TEXT NOT NULL,
      duration INTEGER DEFAULT 60,
      price REAL DEFAULT 0,
      paymentAccount TEXT DEFAULT 'Cash',
      status TEXT DEFAULT 'pending',
      checkin TEXT DEFAULT 'waiting',
      waitingList INTEGER DEFAULT 0,
      participants TEXT DEFAULT '[]',
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS memberships (
      id TEXT PRIMARY KEY,
      clientName TEXT NOT NULL,
      type TEXT NOT NULL,
      total INTEGER DEFAULT 0,
      remaining INTEGER DEFAULT 0,
      expiry TEXT,
      status TEXT DEFAULT 'active',
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      clientName TEXT NOT NULL,
      type TEXT NOT NULL,
      amount REAL DEFAULT 0,
      method TEXT DEFAULT 'Cash',
      date TEXT NOT NULL,
      notes TEXT,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS debts (
      id TEXT PRIMARY KEY,
      clientName TEXT NOT NULL,
      amount REAL DEFAULT 0,
      dueDate TEXT,
      notes TEXT,
      status TEXT DEFAULT 'open',
      paidAt TEXT,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS client_profiles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT,
      email TEXT,
      age INTEGER DEFAULT 0,
      height REAL DEFAULT 0,
      weight REAL DEFAULT 0,
      goal TEXT,
      notes TEXT,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP,
      updatedAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS client_progress (
      id TEXT PRIMARY KEY,
      clientId TEXT NOT NULL,
      date TEXT NOT NULL,
      weight REAL DEFAULT 0,
      bodyFat REAL DEFAULT 0,
      chest REAL DEFAULT 0,
      waist REAL DEFAULT 0,
      hips REAL DEFAULT 0,
      notes TEXT,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS checkins (
      id TEXT PRIMARY KEY,
      clientId TEXT NOT NULL,
      clientName TEXT NOT NULL,
      phone TEXT,
      method TEXT DEFAULT 'qr',
      status TEXT DEFAULT 'inside',
      checkinAt TEXT DEFAULT CURRENT_TIMESTAMP,
      checkoutAt TEXT
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS smart_memberships (
      id TEXT PRIMARY KEY,
      clientName TEXT NOT NULL,
      type TEXT,
      totalSessions INTEGER DEFAULT 0,
      remainingSessions INTEGER DEFAULT 0,
      startDate TEXT,
      endDate TEXT,
      price REAL DEFAULT 0,
      status TEXT DEFAULT 'active',
      frozenAt TEXT,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP,
      updatedAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS membership_usage (
      id TEXT PRIMARY KEY,
      membershipId TEXT NOT NULL,
      clientName TEXT NOT NULL,
      action TEXT NOT NULL,
      sessionsBefore INTEGER DEFAULT 0,
      sessionsAfter INTEGER DEFAULT 0,
      notes TEXT,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS pos_transactions (
      id TEXT PRIMARY KEY,
      receiptNumber TEXT NOT NULL,
      clientName TEXT,
      itemType TEXT,
      description TEXT,
      amount REAL DEFAULT 0,
      paymentMethod TEXT DEFAULT 'cash',
      documentType TEXT DEFAULT 'receipt',
      status TEXT DEFAULT 'paid',
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS cash_closures (
      id TEXT PRIMARY KEY,
      date TEXT NOT NULL,
      cashTotal REAL DEFAULT 0,
      cardTotal REAL DEFAULT 0,
      revolutTotal REAL DEFAULT 0,
      transferTotal REAL DEFAULT 0,
      grandTotal REAL DEFAULT 0,
      transactionsCount INTEGER DEFAULT 0,
      closedAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS exercises (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      muscle TEXT,
      difficulty TEXT,
      instructions TEXT,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS workout_plans (
      id TEXT PRIMARY KEY,
      clientName TEXT NOT NULL,
      name TEXT NOT NULL,
      goal TEXT,
      level TEXT,
      exercisesJson TEXT,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP,
      updatedAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS meal_plans (
      id TEXT PRIMARY KEY,
      clientName TEXT NOT NULL,
      name TEXT NOT NULL,
      calories INTEGER DEFAULT 0,
      protein INTEGER DEFAULT 0,
      carbs INTEGER DEFAULT 0,
      fat INTEGER DEFAULT 0,
      mealsJson TEXT,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP,
      updatedAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS fitness_progress (
      id TEXT PRIMARY KEY,
      clientName TEXT NOT NULL,
      date TEXT,
      weight REAL DEFAULT 0,
      bodyFat REAL DEFAULT 0,
      calories INTEGER DEFAULT 0,
      notes TEXT,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS workout_completions (
      id TEXT PRIMARY KEY,
      clientName TEXT NOT NULL,
      workoutPlanId TEXT,
      exerciseName TEXT,
      completedAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS ai_reports (
      id TEXT PRIMARY KEY,
      clientName TEXT NOT NULL,
      goal TEXT,
      level TEXT,
      notes TEXT,
      reportJson TEXT,
      message TEXT,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const count = await get("SELECT COUNT(*) AS total FROM users");

  if (!count || count.total === 0) {
    const defaultUsers = [
      ["Admin", "admin", "admin123", "admin"],
      ["Alex", "alex", "alex123", "trainer"],
      ["Maria", "maria", "maria123", "trainer"],
      ["Andrei", "andrei", "andrei123", "trainer"],
      ["Client Test", "client", "client123", "client"],
    ];

    for (const u of defaultUsers) {
      const hashedPassword = await bcrypt.hash(u[2], 10);

      await run(
        "INSERT INTO users (id, name, username, password, role) VALUES (?, ?, ?, ?, ?)",
        [uuid(), u[0], u[1], hashedPassword, u[3]]
      );
    }
  }
}

function mapAppointment(row) {
  return {
    ...row,
    price: Number(row.price || 0),
    duration: Number(row.duration || 60),
    waitingList: Boolean(row.waitingList),
    participants: safeJson(row.participants, []),
  };
}

function mapMembership(row) {
  return {
    ...row,
    total: Number(row.total || 0),
    remaining: Number(row.remaining || 0),
  };
}

function mapPayment(row) {
  return {
    ...row,
    amount: Number(row.amount || 0),
  };
}

function mapDebt(row) {
  return {
    ...row,
    amount: Number(row.amount || 0),
  };
}

function mapClientProfile(row) {
  return {
    ...row,
    age: Number(row.age || 0),
    height: Number(row.height || 0),
    weight: Number(row.weight || 0),
  };
}

function mapClientProgress(row) {
  return {
    ...row,
    weight: Number(row.weight || 0),
    bodyFat: Number(row.bodyFat || 0),
    chest: Number(row.chest || 0),
    waist: Number(row.waist || 0),
    hips: Number(row.hips || 0),
  };
}

function safeJson(value, fallback) {
  try {
    return JSON.parse(value || "[]");
  } catch {
    return fallback;
  }
}

/* USERS */

app.get("/api/users", async (req, res) => {
  try {
    const rows = await all("SELECT id, name, username, role, createdAt FROM users ORDER BY createdAt DESC");
    res.json(rows);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/register", async (req, res) => {
  try {
    const user = {
      id: uuid(),
      name: clean(req.body.name),
      username: clean(req.body.username || req.body.email).toLowerCase(),
      password: clean(req.body.password),
      role: clean(req.body.role || "client"),
    };

    if (!user.name || !user.username || !user.password) {
      return res.json({ success: false, error: "Completează toate câmpurile." });
    }

    const existing = await get("SELECT id FROM users WHERE lower(username) = lower(?)", [user.username]);
    if (existing) {
      return res.json({ success: false, error: "Utilizator existent." });
    }

    const hashedPassword = await bcrypt.hash(user.password, 10);

    await run(
      "INSERT INTO users (id, name, username, password, role) VALUES (?, ?, ?, ?, ?)",
      [user.id, user.name, user.username, hashedPassword, user.role]
    );

    const { password, ...safeUser } = user;
    res.json({ success: true, user: safeUser });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/login", async (req, res) => {
  try {
    const username = clean(req.body.username || req.body.email).toLowerCase();
    const password = clean(req.body.password);

    const user = await get(
      "SELECT id, name, username, password, role FROM users WHERE lower(username) = lower(?)",
      [username]
    );

    if (!user) return res.json({ success: false });

    let ok = false;

    if (String(user.password || "").startsWith("$2")) {
      ok = await bcrypt.compare(password, user.password);
    } else {
      ok = user.password === password;

      if (ok) {
        const hashedPassword = await bcrypt.hash(password, 10);
        await run("UPDATE users SET password = ? WHERE id = ?", [hashedPassword, user.id]);
      }
    }

    if (!ok) return res.json({ success: false });

    const { password: pass, ...safeUser } = user;

    res.json({ success: true, user: safeUser });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});



app.put("/api/users/:id", async (req, res) => {
  try {
    const userId = clean(req.params.id);
    const name = clean(req.body.name);
    const email = clean(req.body.email).toLowerCase();
    const role = clean(req.body.role || "client");

    if (!name || !username || !role) {
      return res.json({ success: false, error: "Completează numele, username-ul și rolul." });
    }

    const existing = await get(
      "SELECT id FROM users WHERE lower(username) = lower(?) AND id != ?",
      [username, userId]
    );

    if (existing) {
      return res.json({ success: false, error: "Acest username este deja folosit." });
    }

    await run(
      "UPDATE users SET name = ?, username = ?, role = ? WHERE id = ?",
      [name, username, role, userId]
    );

    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.delete("/api/users/:id", async (req, res) => {
  try {
    const userId = clean(req.params.id);

    const userCount = await get("SELECT COUNT(*) AS total FROM users WHERE role = 'admin'");
    const user = await get("SELECT role FROM users WHERE id = ?", [userId]);

    if (user && user.role === "admin" && userCount.total <= 1) {
      return res.json({ success: false, error: "Nu poți șterge ultimul admin." });
    }

    await run("DELETE FROM users WHERE id = ?", [userId]);

    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/change-password", async (req, res) => {
  try {
    const userId = clean(req.body.userId);
    const oldPassword = clean(req.body.oldPassword);
    const newPassword = clean(req.body.newPassword);

    if (!userId || !oldPassword || !newPassword) {
      return res.json({ success: false, error: "Completează parola veche și parola nouă." });
    }

    if (newPassword.length < 6) {
      return res.json({ success: false, error: "Parola nouă trebuie să aibă minim 6 caractere." });
    }

    const user = await get("SELECT id, password FROM users WHERE id = ?", [userId]);

    if (!user) {
      return res.json({ success: false, error: "User inexistent." });
    }

    let ok = false;

    if (String(user.password || "").startsWith("$2")) {
      ok = await bcrypt.compare(oldPassword, user.password);
    } else {
      ok = user.password === oldPassword;
    }

    if (!ok) {
      return res.json({ success: false, error: "Parola veche este greșită." });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);

    await run("UPDATE users SET password = ? WHERE id = ?", [hashedPassword, userId]);

    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/admin/reset-password", async (req, res) => {
  try {
    const userId = clean(req.body.userId);
    const newPassword = clean(req.body.newPassword);

    if (!userId || !newPassword) {
      return res.json({ success: false, error: "Lipsește userul sau parola nouă." });
    }

    if (newPassword.length < 6) {
      return res.json({ success: false, error: "Parola trebuie să aibă minim 6 caractere." });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);

    await run("UPDATE users SET password = ? WHERE id = ?", [hashedPassword, userId]);

    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

/* APPOINTMENTS */

app.get("/api/appointments", async (req, res) => {
  try {
    const rows = await all("SELECT * FROM appointments ORDER BY date ASC, time ASC");
    res.json(rows.map(mapAppointment));
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/appointments", async (req, res) => {
  try {
    const body = req.body || {};

    const appointment = {
      id: uuid(),
      name: clean(body.name),
      phone: clean(body.phone),
      trainer: clean(body.trainer),
      type: clean(body.type || "individual"),
      groupName: clean(body.groupName),
      date: clean(body.date),
      time: clean(body.time),
      duration: Number(body.duration || 60),
      price: Number(body.price || 0),
      paymentAccount: clean(body.paymentAccount || "Cash"),
      status: clean(body.status || "pending"),
      checkin: clean(body.checkin || "waiting"),
      waitingList: body.waitingList ? 1 : 0,
      participants: JSON.stringify(Array.isArray(body.participants) ? body.participants : []),
      createdAt: new Date().toISOString(),
    };

    if (!appointment.name || !appointment.trainer || !appointment.date || !appointment.time) {
      return res.json({ success: false, error: "Date incomplete." });
    }

    await run(
      `INSERT INTO appointments
      (id, name, phone, trainer, type, groupName, date, time, duration, price, paymentAccount, status, checkin, waitingList, participants, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        appointment.id,
        appointment.name,
        appointment.phone,
        appointment.trainer,
        appointment.type,
        appointment.groupName,
        appointment.date,
        appointment.time,
        appointment.duration,
        appointment.price,
        appointment.paymentAccount,
        appointment.status,
        appointment.checkin,
        appointment.waitingList,
        appointment.participants,
        appointment.createdAt,
      ]
    );

    res.json({ success: true, appointment: { ...appointment, waitingList: Boolean(appointment.waitingList), participants: safeJson(appointment.participants, []) } });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.put("/api/appointments/:id", async (req, res) => {
  try {
    const old = await get("SELECT * FROM appointments WHERE id = ?", [req.params.id]);
    if (!old) return res.sendStatus(404);

    const next = {
      ...old,
      ...req.body,
      waitingList: req.body.waitingList === undefined ? old.waitingList : (req.body.waitingList ? 1 : 0),
      participants: Array.isArray(req.body.participants) ? JSON.stringify(req.body.participants) : old.participants,
    };

    await run(
      `UPDATE appointments SET
        name = ?, phone = ?, trainer = ?, type = ?, groupName = ?, date = ?, time = ?,
        duration = ?, price = ?, paymentAccount = ?, status = ?, checkin = ?, waitingList = ?, participants = ?
      WHERE id = ?`,
      [
        clean(next.name),
        clean(next.phone),
        clean(next.trainer),
        clean(next.type || "individual"),
        clean(next.groupName),
        clean(next.date),
        clean(next.time),
        Number(next.duration || 60),
        Number(next.price || 0),
        clean(next.paymentAccount || "Cash"),
        clean(next.status || "pending"),
        clean(next.checkin || "waiting"),
        next.waitingList ? 1 : 0,
        next.participants,
        req.params.id,
      ]
    );

    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.delete("/api/appointments/:id", async (req, res) => {
  try {
    await run("DELETE FROM appointments WHERE id = ?", [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

/* MEMBERSHIPS */

app.get("/api/memberships", async (req, res) => {
  try {
    const rows = await all("SELECT * FROM memberships ORDER BY createdAt DESC");
    res.json(rows.map(mapMembership));
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/memberships", async (req, res) => {
  try {
    const membership = {
      id: uuid(),
      clientName: clean(req.body.clientName),
      type: clean(req.body.type),
      total: Number(req.body.total || 0),
      remaining: Number(req.body.remaining ?? req.body.total ?? 0),
      expiry: clean(req.body.expiry),
      status: "active",
      createdAt: new Date().toISOString(),
    };

    if (!membership.clientName || !membership.type) {
      return res.json({ success: false, error: "Completează clientul și tipul abonamentului." });
    }

    await run(
      "INSERT INTO memberships (id, clientName, type, total, remaining, expiry, status, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [
        membership.id,
        membership.clientName,
        membership.type,
        membership.total,
        membership.remaining,
        membership.expiry,
        membership.status,
        membership.createdAt,
      ]
    );

    res.json({ success: true, membership });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.put("/api/memberships/:id", async (req, res) => {
  try {
    const old = await get("SELECT * FROM memberships WHERE id = ?", [req.params.id]);
    if (!old) return res.sendStatus(404);

    const next = { ...old, ...req.body };

    await run(
      "UPDATE memberships SET clientName = ?, type = ?, total = ?, remaining = ?, expiry = ?, status = ? WHERE id = ?",
      [
        clean(next.clientName),
        clean(next.type),
        Number(next.total || 0),
        Number(next.remaining || 0),
        clean(next.expiry),
        clean(next.status || "active"),
        req.params.id,
      ]
    );

    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});



/* CRM CLIENTS */

app.get("/api/client-profiles", async (req, res) => {
  try {
    const rows = await all("SELECT * FROM client_profiles ORDER BY name ASC");
    res.json(rows.map(mapClientProfile));
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/client-profiles", async (req, res) => {
  try {
    const id = clean(req.body.id) || uuid();
    const name = clean(req.body.name);
    const phone = clean(req.body.phone);
    const email = clean(req.body.email);
    const age = Number(req.body.age || 0);
    const height = Number(req.body.height || 0);
    const weight = Number(req.body.weight || 0);
    const goal = clean(req.body.goal);
    const notes = clean(req.body.notes);

    if (!name) {
      return res.json({ success: false, error: "Completează numele clientului." });
    }

    const existing = await get("SELECT id FROM client_profiles WHERE id = ?", [id]);

    if (existing) {
      await run(
        "UPDATE client_profiles SET name = ?, phone = ?, email = ?, age = ?, height = ?, weight = ?, goal = ?, notes = ?, updatedAt = ? WHERE id = ?",
        [name, phone, email, age, height, weight, goal, notes, new Date().toISOString(), id]
      );
    } else {
      await run(
        "INSERT INTO client_profiles (id, name, phone, email, age, height, weight, goal, notes, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [id, name, phone, email, age, height, weight, goal, notes, new Date().toISOString(), new Date().toISOString()]
      );
    }

    res.json({ success: true, id });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.delete("/api/client-profiles/:id", async (req, res) => {
  try {
    await run("DELETE FROM client_progress WHERE clientId = ?", [req.params.id]);
    await run("DELETE FROM client_profiles WHERE id = ?", [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.get("/api/client-progress/:clientId", async (req, res) => {
  try {
    const rows = await all(
      "SELECT * FROM client_progress WHERE clientId = ? ORDER BY date DESC",
      [req.params.clientId]
    );
    res.json(rows.map(mapClientProgress));
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/client-progress", async (req, res) => {
  try {
    const progress = {
      id: uuid(),
      clientId: clean(req.body.clientId),
      date: clean(req.body.date),
      weight: Number(req.body.weight || 0),
      bodyFat: Number(req.body.bodyFat || 0),
      chest: Number(req.body.chest || 0),
      waist: Number(req.body.waist || 0),
      hips: Number(req.body.hips || 0),
      notes: clean(req.body.notes),
      createdAt: new Date().toISOString(),
    };

    if (!progress.clientId || !progress.date) {
      return res.json({ success: false, error: "Alege clientul și data progresului." });
    }

    await run(
      "INSERT INTO client_progress (id, clientId, date, weight, bodyFat, chest, waist, hips, notes, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [progress.id, progress.clientId, progress.date, progress.weight, progress.bodyFat, progress.chest, progress.waist, progress.hips, progress.notes, progress.createdAt]
    );

    if (progress.weight > 0) {
      await run(
        "UPDATE client_profiles SET weight = ?, updatedAt = ? WHERE id = ?",
        [progress.weight, new Date().toISOString(), progress.clientId]
      );
    }

    res.json({ success: true, progress });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.delete("/api/client-progress/:id", async (req, res) => {
  try {
    await run("DELETE FROM client_progress WHERE id = ?", [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});








/* PUBLIC ONLINE BOOKING */

const PUBLIC_TIME_SLOTS = [
  "07:00", "08:00", "09:00", "10:00", "11:00",
  "12:00", "13:00", "14:00", "15:00", "16:00",
  "17:00", "18:00", "19:00", "20:00", "21:00"
];

function normalizeLower(value) {
  return String(value || "").trim().toLowerCase();
}

function overlapsTime(aTime, aDuration, bTime, bDuration) {
  const toMinutes = (time) => {
    const [h, m] = String(time || "00:00").split(":").map(Number);
    return h * 60 + m;
  };

  const aStart = toMinutes(aTime);
  const aEnd = aStart + Number(aDuration || 60);
  const bStart = toMinutes(bTime);
  const bEnd = bStart + Number(bDuration || 60);

  return aStart < bEnd && bStart < aEnd;
}

async function getAllAppointmentsSafe() {
  try {
    return await all("SELECT * FROM appointments ORDER BY date DESC, time DESC");
  } catch {
    return [];
  }
}

app.get("/api/public/trainers", async (req, res) => {
  try {
    let trainers = [];

    try {
      const rows = await all("SELECT name FROM users WHERE role = 'trainer' ORDER BY name ASC");
      trainers = rows.map((r) => r.name).filter(Boolean);
    } catch {
      trainers = [];
    }

    if (!trainers.length) {
      trainers = ["Alex", "Maria", "Andrei"];
    }

    res.json({ success: true, trainers });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.get("/api/public/availability", async (req, res) => {
  try {
    const trainer = clean(req.query.trainer);
    const date = clean(req.query.date);
    const type = clean(req.query.type || "individual");
    const groupName = clean(req.query.groupName);

    const appointments = await getAllAppointmentsSafe();

    const sameDayTrainer = appointments.filter((a) =>
      clean(a.trainer) === trainer &&
      clean(a.date) === date &&
      clean(a.status) !== "cancelled"
    );

    let groupInfo = null;

    if (type === "group" && groupName) {
      const groupRows = sameDayTrainer.filter((a) =>
        clean(a.type) === "group" &&
        normalizeLower(a.groupName) === normalizeLower(groupName)
      );

      const participants = groupRows.reduce((total, a) => {
        const participantsArray = Array.isArray(a.participants)
          ? a.participants
          : [];
        return total + Math.max(1, participantsArray.length || 1);
      }, 0);

      groupInfo = {
        groupName,
        count: participants,
        max: 40,
      };
    }

    const slots = PUBLIC_TIME_SLOTS.map((time) => {
      let available = true;

      if (type === "individual") {
        available = !sameDayTrainer.some((a) =>
          overlapsTime(time, 60, a.time, a.duration || 60)
        );
      }

      if (type === "group") {
        if (groupName && groupInfo && groupInfo.count >= 40) {
          available = false;
        } else {
          available = true;
        }
      }

      return { time, available };
    });

    res.json({
      success: true,
      slots,
      availableCount: slots.filter((s) => s.available).length,
      groupInfo,
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/public/bookings", async (req, res) => {
  try {
    if (clean(req.body.website)) {
      return res.json({ success: false, error: "Spam detectat." });
    }

    const name = clean(req.body.name);
    const phone = clean(req.body.phone);
    const trainer = clean(req.body.trainer);
    const type = clean(req.body.type || "individual");
    const groupName = clean(req.body.groupName);
    const date = clean(req.body.date);
    const time = clean(req.body.time);
    const duration = Number(req.body.duration || 60);

    if (!name) return res.json({ success: false, error: "Completează numele." });
    if (!phone) return res.json({ success: false, error: "Completează telefonul." });
    if (!trainer) return res.json({ success: false, error: "Alege trainerul." });
    if (!date) return res.json({ success: false, error: "Alege data." });
    if (!time) return res.json({ success: false, error: "Alege ora." });

    const appointments = await getAllAppointmentsSafe();

    const sameDayTrainer = appointments.filter((a) =>
      clean(a.trainer) === trainer &&
      clean(a.date) === date &&
      clean(a.status) !== "cancelled"
    );

    if (type === "individual") {
      const busy = sameDayTrainer.some((a) =>
        overlapsTime(time, duration, a.time, a.duration || 60)
      );

      if (busy) {
        return res.json({
          success: false,
          error: "Trainerul este deja ocupat la această oră.",
        });
      }
    }

    if (type === "group") {
      const groupRows = sameDayTrainer.filter((a) =>
        clean(a.type) === "group" &&
        normalizeLower(a.groupName) === normalizeLower(groupName)
      );

      const count = groupRows.reduce((total, a) => {
        const participantsArray = Array.isArray(a.participants)
          ? a.participants
          : [];
        return total + Math.max(1, participantsArray.length || 1);
      }, 0);

      if (count >= 40) {
        return res.json({
          success: false,
          error: "Grupa este plină.",
        });
      }
    }

    const appointment = {
      id: uuid(),
      name,
      phone,
      email: clean(req.body.email),
      trainer,
      type,
      groupName,
      date,
      time,
      duration,
      price: 0,
      status: "pending",
      checkin: "waiting",
      notes: clean(req.body.notes),
      source: "public_booking",
      participants: type === "group" ? [{ name, phone }] : [],
      createdAt: new Date().toISOString(),
    };

    await run(
      `INSERT INTO appointments (
        id, name, phone, trainer, type, groupName, date, time, duration,
        price, status, checkin, notes, source, participantsJson, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        appointment.id,
        appointment.name,
        appointment.phone,
        appointment.trainer,
        appointment.type,
        appointment.groupName,
        appointment.date,
        appointment.time,
        appointment.duration,
        appointment.price,
        appointment.status,
        appointment.checkin,
        appointment.notes,
        appointment.source,
        JSON.stringify(appointment.participants),
        appointment.createdAt,
      ]
    );

    res.json({ success: true, appointment });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

/* AI FITNESS ASSISTANT - RULE BASED */

function daysBetween(dateString) {
  if (!dateString) return 999;
  const d = new Date(dateString);
  const now = new Date();
  return Math.floor((now - d) / (1000 * 60 * 60 * 24));
}

function buildAiReport({ clientName, goal, level, notes, appointments, progress, workoutPlans, mealPlans, memberships }) {
  const clientAppointments = appointments.filter((a) =>
    String(a.name || "").toLowerCase() === String(clientName || "").toLowerCase()
  );

  const clientProgress = progress.filter((p) =>
    String(p.clientName || "").toLowerCase() === String(clientName || "").toLowerCase()
  );

  const clientWorkouts = workoutPlans.filter((p) =>
    String(p.clientName || "").toLowerCase() === String(clientName || "").toLowerCase()
  );

  const clientMeals = mealPlans.filter((p) =>
    String(p.clientName || "").toLowerCase() === String(clientName || "").toLowerCase()
  );

  const clientMemberships = memberships.filter((m) =>
    String(m.clientName || m.name || "").toLowerCase() === String(clientName || "").toLowerCase()
  );

  const lastAppointment = clientAppointments
    .slice()
    .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))[0];

  const daysInactive = daysBetween(lastAppointment?.date);
  const attendanceCount = clientAppointments.filter((a) => a.checkin === "checked_in" || a.status === "done" || a.status === "confirmed").length;
  const cancelledCount = clientAppointments.filter((a) => a.status === "cancelled" || a.checkin === "absent").length;

  const latestProgress = clientProgress[0];
  const olderProgress = clientProgress[clientProgress.length - 1];

  let progressText = "Nu există suficient progres salvat.";
  if (latestProgress && olderProgress && latestProgress.id !== olderProgress.id) {
    const diff = Number(latestProgress.weight || 0) - Number(olderProgress.weight || 0);
    if (diff < -1) progressText = `Clientul a scăzut aproximativ ${Math.abs(diff).toFixed(1)} kg. Direcția este bună pentru slăbire/definire.`;
    else if (diff > 1) progressText = `Clientul a crescut aproximativ ${diff.toFixed(1)} kg. Poate fi bun pentru masă musculară, dar verifică body fat.`;
    else progressText = "Greutatea este relativ stabilă. Poate fi nevoie de ajustare calorii sau intensitate.";
  }

  let riskScore = 20;
  if (daysInactive > 14) riskScore += 35;
  if (daysInactive > 30) riskScore += 25;
  if (cancelledCount >= 3) riskScore += 20;
  if (!clientWorkouts.length) riskScore += 10;
  if (!clientMeals.length) riskScore += 10;
  if (attendanceCount >= 6) riskScore -= 15;
  riskScore = Math.max(0, Math.min(100, riskScore));

  const riskLabel = riskScore >= 70 ? "Risc ridicat" : riskScore >= 40 ? "Risc mediu" : "Risc redus";

  const workoutRecommendations = [];
  if (goal === "slabire" || goal === "definire") {
    workoutRecommendations.push("3-4 antrenamente/săptămână cu full body + cardio moderat.");
    workoutRecommendations.push("Adaugă 15-25 minute cardio după antrenament sau în zile separate.");
    workoutRecommendations.push("Păstrează pauze scurte: 45-75 secunde.");
  } else if (goal === "masa musculara") {
    workoutRecommendations.push("Split Push/Pull/Legs sau Upper/Lower, 4 zile/săptămână.");
    workoutRecommendations.push("Folosește progresie: creștere treptată greutate sau repetări.");
    workoutRecommendations.push("Pauze 90-150 secunde la exercițiile de bază.");
  } else if (goal === "forta") {
    workoutRecommendations.push("Prioritizează mișcări de bază: genuflexiuni, îndreptări, împins, tracțiuni.");
    workoutRecommendations.push("Seturi 3-5, repetări 3-6, pauze 2-3 minute.");
  } else {
    workoutRecommendations.push("Program mixt 3 zile/săptămână: forță, mobilitate și cardio.");
  }

  if (level === "incepator") workoutRecommendations.push("Menține tehnica simplă și evită volum prea mare în primele 4 săptămâni.");
  if (level === "avansat") workoutRecommendations.push("Poți introduce superseturi, tempo controlat și periodizare pe 6-8 săptămâni.");

  const mealRecommendations = [];
  if (goal === "slabire" || goal === "definire") {
    mealRecommendations.push("Deficit caloric moderat: aproximativ 300-500 kcal sub menținere.");
    mealRecommendations.push("Proteine ridicate: 1.6-2.2 g/kg corp.");
    mealRecommendations.push("Carbohidrații să fie concentrați în jurul antrenamentului.");
  } else if (goal === "masa musculara") {
    mealRecommendations.push("Surplus caloric controlat: 200-350 kcal peste menținere.");
    mealRecommendations.push("Proteine 1.6-2.0 g/kg corp și carbo suficienți pentru performanță.");
  } else {
    mealRecommendations.push("Menține mese echilibrate cu proteine la fiecare masă.");
  }

  const insights = [
    `Scor retenție estimat: ${100 - riskScore}/100.`,
    `Ultima activitate: ${lastAppointment?.date || "necunoscut"}.`,
    progressText,
    clientWorkouts.length ? "Clientul are plan workout asignat." : "Clientul nu are încă plan workout asignat.",
    clientMeals.length ? "Clientul are plan alimentar asignat." : "Clientul nu are încă meal plan asignat.",
  ];

  const trainerSuggestions = [
    riskScore >= 70 ? "Contactează clientul azi cu un mesaj personal." : "Menține follow-up săptămânal.",
    !clientWorkouts.length ? "Creează un workout simplu și clar pentru client." : "Revizuiește planul workout după progres.",
    !clientMeals.length ? "Adaugă un meal plan de bază." : "Ajustează caloriile în funcție de progres.",
  ];

  const message = `Salut, ${clientName}! Am analizat progresul tău și îți recomand să continuăm cu obiectivul de ${goal}. Pentru perioada următoare, ne concentrăm pe consecvență, antrenamente adaptate nivelului tău și ajustări mici la alimentație. Hai să ținem ritmul și să verificăm progresul săptămânal. 💪`;

  return {
    clientName,
    goal,
    level,
    riskScore,
    riskLabel,
    daysInactive,
    attendanceCount,
    cancelledCount,
    insights,
    workoutRecommendations,
    mealRecommendations,
    trainerSuggestions,
    message,
    notes,
  };
}

app.post("/api/ai/analyze", async (req, res) => {
  try {
    const clientName = clean(req.body.clientName);
    const goal = clean(req.body.goal || "mentenanta");
    const level = clean(req.body.level || "incepator");
    const notes = clean(req.body.notes);

    if (!clientName) return res.json({ success: false, error: "Completează numele clientului." });

    const appointments = await all("SELECT * FROM appointments");
    const progress = await all("SELECT * FROM fitness_progress ORDER BY date DESC, createdAt DESC");
    const workoutPlansRaw = await all("SELECT * FROM workout_plans ORDER BY updatedAt DESC");
    const mealPlansRaw = await all("SELECT * FROM meal_plans ORDER BY updatedAt DESC");
    let memberships = [];
    try {
      memberships = await all("SELECT * FROM memberships");
    } catch {
      memberships = [];
    }

    const workoutPlans = workoutPlansRaw.map((r) => ({ ...r, exercises: safeJsonParse(r.exercisesJson) }));
    const mealPlans = mealPlansRaw.map((r) => ({ ...r, meals: safeJsonParse(r.mealsJson) }));

    const report = buildAiReport({ clientName, goal, level, notes, appointments, progress, workoutPlans, mealPlans, memberships });

    res.json({ success: true, report });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/ai/reports", async (req, res) => {
  try {
    const report = req.body.report || {};
    const item = {
      id: uuid(),
      clientName: clean(report.clientName || req.body.clientName),
      goal: clean(report.goal || req.body.goal),
      level: clean(report.level || req.body.level),
      notes: clean(report.notes || req.body.notes),
      reportJson: JSON.stringify(report),
      message: clean(req.body.message || report.message),
      createdAt: new Date().toISOString(),
    };

    if (!item.clientName) return res.json({ success: false, error: "Lipsește clientul." });

    await run(
      "INSERT INTO ai_reports (id, clientName, goal, level, notes, reportJson, message, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [item.id, item.clientName, item.goal, item.level, item.notes, item.reportJson, item.message, item.createdAt]
    );

    res.json({ success: true, aiReport: item });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

/* WORKOUT BUILDER + MEAL PLANNER */

function parseLinesToItems(text, type = "workout") {
  return String(text || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split("|").map((p) => p.trim());

      if (type === "meal") {
        return {
          meal: parts[0] || "",
          description: parts[1] || "",
          calories: parts[2] || "",
        };
      }

      return {
        exercise: parts[0] || "",
        muscle: parts[1] || "",
        sets: parts[2] || "",
        reps: parts[3] || "",
        rest: parts[4] || "",
      };
    });
}

function safeJsonParse(value, fallback = []) {
  try {
    return JSON.parse(value || "[]");
  } catch {
    return fallback;
  }
}

app.get("/api/exercises", async (req, res) => {
  try {
    const rows = await all("SELECT * FROM exercises ORDER BY createdAt DESC");
    res.json(rows);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/exercises", async (req, res) => {
  try {
    const item = {
      id: uuid(),
      name: clean(req.body.name),
      muscle: clean(req.body.muscle),
      difficulty: clean(req.body.difficulty),
      instructions: clean(req.body.instructions),
      createdAt: new Date().toISOString(),
    };

    if (!item.name) return res.json({ success: false, error: "Completează numele exercițiului." });

    await run(
      "INSERT INTO exercises (id, name, muscle, difficulty, instructions, createdAt) VALUES (?, ?, ?, ?, ?, ?)",
      [item.id, item.name, item.muscle, item.difficulty, item.instructions, item.createdAt]
    );

    res.json({ success: true, exercise: item });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.delete("/api/exercises/:id", async (req, res) => {
  try {
    await run("DELETE FROM exercises WHERE id = ?", [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.get("/api/workout-plans", async (req, res) => {
  try {
    const rows = await all("SELECT * FROM workout_plans ORDER BY updatedAt DESC");
    res.json(rows.map((r) => ({ ...r, exercises: safeJsonParse(r.exercisesJson) })));
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/workout-plans", async (req, res) => {
  try {
    const exercises = Array.isArray(req.body.exercises)
      ? req.body.exercises
      : parseLinesToItems(req.body.exercisesText, "workout");

    const item = {
      id: uuid(),
      clientName: clean(req.body.clientName),
      name: clean(req.body.name),
      goal: clean(req.body.goal),
      level: clean(req.body.level),
      exercisesJson: JSON.stringify(exercises),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    if (!item.clientName) return res.json({ success: false, error: "Completează clientul." });
    if (!item.name) return res.json({ success: false, error: "Completează numele planului." });

    await run(
      "INSERT INTO workout_plans (id, clientName, name, goal, level, exercisesJson, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [item.id, item.clientName, item.name, item.goal, item.level, item.exercisesJson, item.createdAt, item.updatedAt]
    );

    res.json({ success: true, workoutPlan: { ...item, exercises } });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.delete("/api/workout-plans/:id", async (req, res) => {
  try {
    await run("DELETE FROM workout_plans WHERE id = ?", [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.get("/api/meal-plans", async (req, res) => {
  try {
    const rows = await all("SELECT * FROM meal_plans ORDER BY updatedAt DESC");
    res.json(rows.map((r) => ({ ...r, meals: safeJsonParse(r.mealsJson) })));
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/meal-plans", async (req, res) => {
  try {
    const meals = Array.isArray(req.body.meals)
      ? req.body.meals
      : parseLinesToItems(req.body.mealsText, "meal");

    const item = {
      id: uuid(),
      clientName: clean(req.body.clientName),
      name: clean(req.body.name),
      calories: Number(req.body.calories || 0),
      protein: Number(req.body.protein || 0),
      carbs: Number(req.body.carbs || 0),
      fat: Number(req.body.fat || 0),
      mealsJson: JSON.stringify(meals),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    if (!item.clientName) return res.json({ success: false, error: "Completează clientul." });
    if (!item.name) return res.json({ success: false, error: "Completează numele planului alimentar." });

    await run(
      "INSERT INTO meal_plans (id, clientName, name, calories, protein, carbs, fat, mealsJson, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [item.id, item.clientName, item.name, item.calories, item.protein, item.carbs, item.fat, item.mealsJson, item.createdAt, item.updatedAt]
    );

    res.json({ success: true, mealPlan: { ...item, meals } });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.delete("/api/meal-plans/:id", async (req, res) => {
  try {
    await run("DELETE FROM meal_plans WHERE id = ?", [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.get("/api/fitness-progress", async (req, res) => {
  try {
    const rows = await all("SELECT * FROM fitness_progress ORDER BY date DESC, createdAt DESC LIMIT 500");
    res.json(rows);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/fitness-progress", async (req, res) => {
  try {
    const item = {
      id: uuid(),
      clientName: clean(req.body.clientName),
      date: clean(req.body.date || new Date().toISOString().slice(0, 10)),
      weight: Number(req.body.weight || 0),
      bodyFat: Number(req.body.bodyFat || 0),
      calories: Number(req.body.calories || 0),
      notes: clean(req.body.notes),
      createdAt: new Date().toISOString(),
    };

    if (!item.clientName) return res.json({ success: false, error: "Completează clientul." });

    await run(
      "INSERT INTO fitness_progress (id, clientName, date, weight, bodyFat, calories, notes, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [item.id, item.clientName, item.date, item.weight, item.bodyFat, item.calories, item.notes, item.createdAt]
    );

    res.json({ success: true, progress: item });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/workout-completions", async (req, res) => {
  try {
    const item = {
      id: uuid(),
      clientName: clean(req.body.clientName),
      workoutPlanId: clean(req.body.workoutPlanId),
      exerciseName: clean(req.body.exerciseName),
      completedAt: new Date().toISOString(),
    };

    await run(
      "INSERT INTO workout_completions (id, clientName, workoutPlanId, exerciseName, completedAt) VALUES (?, ?, ?, ?, ?)",
      [item.id, item.clientName, item.workoutPlanId, item.exerciseName, item.completedAt]
    );

    res.json({ success: true, completion: item });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

/* POS / FACTURARE */

function receiptNumber() {
  const d = new Date();
  const stamp = d.toISOString().slice(0, 10).replace(/-/g, "");
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `POS-${stamp}-${rand}`;
}

function normalizePos(row) {
  return {
    ...row,
    amount: Number(row.amount || 0),
  };
}

app.get("/api/pos/transactions", async (req, res) => {
  try {
    const rows = await all(
      "SELECT * FROM pos_transactions ORDER BY createdAt DESC LIMIT 300"
    );
    res.json(rows.map(normalizePos));
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/pos/transactions", async (req, res) => {
  try {
    const item = {
      id: uuid(),
      receiptNumber: receiptNumber(),
      clientName: clean(req.body.clientName),
      itemType: clean(req.body.itemType || "Serviciu"),
      description: clean(req.body.description || req.body.itemType || "Serviciu fitness"),
      amount: Number(req.body.amount || 0),
      paymentMethod: clean(req.body.paymentMethod || "cash"),
      documentType: clean(req.body.documentType || "receipt"),
      status: "paid",
      createdAt: new Date().toISOString(),
    };

    if (!item.clientName) {
      return res.json({ success: false, error: "Completează numele clientului." });
    }

    if (!item.amount || item.amount <= 0) {
      return res.json({ success: false, error: "Completează o sumă validă." });
    }

    await run(
      "INSERT INTO pos_transactions (id, receiptNumber, clientName, itemType, description, amount, paymentMethod, documentType, status, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [item.id, item.receiptNumber, item.clientName, item.itemType, item.description, item.amount, item.paymentMethod, item.documentType, item.status, item.createdAt]
    );

    res.json({ success: true, transaction: item });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.get("/api/pos/report", async (req, res) => {
  try {
    const date = clean(req.query.date || new Date().toISOString().slice(0, 10));
    const start = `${date}T00:00:00`;
    const end = `${date}T23:59:59`;

    const rows = await all(
      "SELECT * FROM pos_transactions WHERE createdAt >= ? AND createdAt <= ? ORDER BY createdAt DESC",
      [start, end]
    );

    const totals = {
      cash: 0,
      card: 0,
      revolut: 0,
      transfer: 0,
      grandTotal: 0,
      count: rows.length,
    };

    rows.forEach((r) => {
      const amount = Number(r.amount || 0);
      if (totals[r.paymentMethod] !== undefined) totals[r.paymentMethod] += amount;
      totals.grandTotal += amount;
    });

    res.json({
      success: true,
      date,
      rows: rows.map(normalizePos),
      totals,
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/pos/close-day", async (req, res) => {
  try {
    const date = clean(req.body.date || new Date().toISOString().slice(0, 10));
    const start = `${date}T00:00:00`;
    const end = `${date}T23:59:59`;

    const rows = await all(
      "SELECT * FROM pos_transactions WHERE createdAt >= ? AND createdAt <= ?",
      [start, end]
    );

    const totals = {
      cashTotal: 0,
      cardTotal: 0,
      revolutTotal: 0,
      transferTotal: 0,
      grandTotal: 0,
      transactionsCount: rows.length,
    };

    rows.forEach((r) => {
      const amount = Number(r.amount || 0);
      if (r.paymentMethod === "cash") totals.cashTotal += amount;
      if (r.paymentMethod === "card") totals.cardTotal += amount;
      if (r.paymentMethod === "revolut") totals.revolutTotal += amount;
      if (r.paymentMethod === "transfer") totals.transferTotal += amount;
      totals.grandTotal += amount;
    });

    const existing = await get("SELECT id FROM cash_closures WHERE date = ?", [date]);
    const id = existing?.id || uuid();

    if (existing) {
      await run(
        "UPDATE cash_closures SET cashTotal=?, cardTotal=?, revolutTotal=?, transferTotal=?, grandTotal=?, transactionsCount=?, closedAt=? WHERE id=?",
        [totals.cashTotal, totals.cardTotal, totals.revolutTotal, totals.transferTotal, totals.grandTotal, totals.transactionsCount, new Date().toISOString(), id]
      );
    } else {
      await run(
        "INSERT INTO cash_closures (id, date, cashTotal, cardTotal, revolutTotal, transferTotal, grandTotal, transactionsCount, closedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [id, date, totals.cashTotal, totals.cardTotal, totals.revolutTotal, totals.transferTotal, totals.grandTotal, totals.transactionsCount, new Date().toISOString()]
      );
    }

    res.json({ success: true, closure: { id, date, ...totals } });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

/* PAYROLL TRAINERI */

function monthRange(month) {
  const safeMonth = clean(month || new Date().toISOString().slice(0, 7));
  const start = `${safeMonth}-01`;
  const d = new Date(`${start}T00:00:00`);
  d.setMonth(d.getMonth() + 1);
  const end = d.toISOString().slice(0, 10);
  return { month: safeMonth, start, end };
}

function appointmentRevenue(a) {
  return Number(a.price || a.amount || a.total || 0);
}

app.post("/api/payroll/calculate", async (req, res) => {
  try {
    const { month, start, end } = monthRange(req.body.month);
    const trainerFilter = clean(req.body.trainer || "all");
    const percent = Number(req.body.percent || 0);
    const fixedPerSession = Number(req.body.fixedPerSession || 0);
    const bonus = Number(req.body.bonus || 0);
    const penalty = Number(req.body.penalty || 0);

    const appointments = await all(
      "SELECT * FROM appointments WHERE date >= ? AND date < ?",
      [start, end]
    );

    const filtered = trainerFilter === "all"
      ? appointments
      : appointments.filter((a) => a.trainer === trainerFilter);

    const byTrainer = {};

    for (const a of filtered) {
      const trainer = a.trainer || "Nesetat";

      if (!byTrainer[trainer]) {
        byTrainer[trainer] = {
          trainer,
          sessions: 0,
          groupSessions: 0,
          individualSessions: 0,
          doneSessions: 0,
          cancelledSessions: 0,
          hours: 0,
          revenue: 0,
        };
      }

      const item = byTrainer[trainer];
      item.sessions += 1;

      if (a.type === "group") item.groupSessions += 1;
      else item.individualSessions += 1;

      if (a.status === "done" || a.status === "confirmed") item.doneSessions += 1;
      if (a.status === "cancelled") item.cancelledSessions += 1;

      item.hours += Number(a.duration || 60) / 60;
      item.revenue += appointmentRevenue(a);
    }

    const rows = Object.values(byTrainer).map((t) => {
      const percentCommission = t.revenue * percent / 100;
      const fixedCommission = t.sessions * fixedPerSession;
      const payout = percentCommission + fixedCommission + bonus - penalty;
      const netProfit = t.revenue - payout;

      return {
        ...t,
        month,
        percent,
        fixedPerSession,
        bonus,
        penalty,
        percentCommission,
        fixedCommission,
        payout,
        netProfit,
      };
    }).sort((a, b) => b.revenue - a.revenue);

    const totals = rows.reduce((acc, r) => {
      acc.sessions += r.sessions;
      acc.hours += r.hours;
      acc.revenue += r.revenue;
      acc.payout += r.payout;
      acc.netProfit += r.netProfit;
      return acc;
    }, { sessions: 0, hours: 0, revenue: 0, payout: 0, netProfit: 0 });

    res.json({
      success: true,
      month,
      rows,
      totals,
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

/* SMART MEMBERSHIPS */
function normalizeSmartMembership(row) { return { ...row, totalSessions: Number(row.totalSessions || 0), remainingSessions: Number(row.remainingSessions || 0), price: Number(row.price || 0) }; }
async function expireOldMemberships() {
  const today = new Date().toISOString().slice(0, 10);
  await run("UPDATE smart_memberships SET status = 'expired', updatedAt = ? WHERE status = 'active' AND endDate IS NOT NULL AND endDate != '' AND endDate < ?", [new Date().toISOString(), today]);
  await run("UPDATE smart_memberships SET status = 'expired', updatedAt = ? WHERE status = 'active' AND totalSessions > 0 AND remainingSessions <= 0", [new Date().toISOString()]);
}
app.get('/api/smart-memberships', async (req, res) => { try { await expireOldMemberships(); const rows = await all('SELECT * FROM smart_memberships ORDER BY createdAt DESC'); res.json(rows.map(normalizeSmartMembership)); } catch(e){ res.status(500).json({success:false,error:e.message}); } });
app.post('/api/smart-memberships', async (req, res) => { try { const totalSessions=Number(req.body.totalSessions||0); const remainingSessions=req.body.remainingSessions!==undefined?Number(req.body.remainingSessions||0):totalSessions; const item={id:clean(req.body.id)||uuid(),clientName:clean(req.body.clientName),type:clean(req.body.type),totalSessions,remainingSessions,startDate:clean(req.body.startDate),endDate:clean(req.body.endDate),price:Number(req.body.price||0),status:clean(req.body.status||'active'),updatedAt:new Date().toISOString()}; if(!item.clientName) return res.json({success:false,error:'Completează numele clientului.'}); const existing=await get('SELECT id FROM smart_memberships WHERE id = ?',[item.id]); if(existing){ await run('UPDATE smart_memberships SET clientName=?, type=?, totalSessions=?, remainingSessions=?, startDate=?, endDate=?, price=?, status=?, updatedAt=? WHERE id=?',[item.clientName,item.type,item.totalSessions,item.remainingSessions,item.startDate,item.endDate,item.price,item.status,item.updatedAt,item.id]); } else { await run('INSERT INTO smart_memberships (id, clientName, type, totalSessions, remainingSessions, startDate, endDate, price, status, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',[item.id,item.clientName,item.type,item.totalSessions,item.remainingSessions,item.startDate,item.endDate,item.price,item.status,new Date().toISOString(),item.updatedAt]); } res.json({success:true,membership:item}); } catch(e){ res.status(500).json({success:false,error:e.message}); } });
app.put('/api/smart-memberships/:id/status', async (req,res)=>{ try{ const status=clean(req.body.status); const frozenAt=status==='frozen'?new Date().toISOString():null; await run('UPDATE smart_memberships SET status=?, frozenAt=?, updatedAt=? WHERE id=?',[status,frozenAt,new Date().toISOString(),req.params.id]); res.json({success:true}); }catch(e){res.status(500).json({success:false,error:e.message});}});
app.delete('/api/smart-memberships/:id', async (req,res)=>{ try{ await run('DELETE FROM membership_usage WHERE membershipId=?',[req.params.id]); await run('DELETE FROM smart_memberships WHERE id=?',[req.params.id]); res.json({success:true}); }catch(e){res.status(500).json({success:false,error:e.message});}});
app.get('/api/membership-usage', async (req,res)=>{ try{ const rows=await all('SELECT * FROM membership_usage ORDER BY createdAt DESC LIMIT 300'); res.json(rows); }catch(e){res.status(500).json({success:false,error:e.message});}});
app.post('/api/smart-memberships/run-automation', async (req,res)=>{ try{ await expireOldMemberships(); const rows=(await all('SELECT * FROM smart_memberships ORDER BY createdAt DESC')).map(normalizeSmartMembership); const today=new Date().toISOString().slice(0,10); const alerts=rows.filter(m=>{ if(m.status!=='active') return true; if(m.remainingSessions<=2 && m.totalSessions>0) return true; if(m.endDate){ const diff=Math.ceil((new Date(m.endDate)-new Date(today))/86400000); return diff<=3;} return false;}); res.json({success:true,alerts}); }catch(e){res.status(500).json({success:false,error:e.message});}});

/* QR CHECK-IN */

app.get("/api/checkins", async (req, res) => {
  try {
    const rows = await all("SELECT * FROM checkins ORDER BY checkinAt DESC LIMIT 300");
    res.json(rows);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.get("/api/checkins/live", async (req, res) => {
  try {
    const rows = await all(
      "SELECT * FROM checkins WHERE status = 'inside' ORDER BY checkinAt DESC"
    );
    res.json(rows);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/checkins", async (req, res) => {
  try {
    const clientId = clean(req.body.clientId);
    const method = clean(req.body.method || "qr");

    const client = await get("SELECT * FROM client_profiles WHERE id = ?", [clientId]);

    if (!client) {
      return res.json({ success: false, error: "Clientul nu există în CRM." });
    }

    const membership = await get(
      "SELECT * FROM smart_memberships WHERE LOWER(clientName) = LOWER(?) ORDER BY createdAt DESC LIMIT 1",
      [client.name]
    );

    if (!membership) return res.json({ success: false, error: "Clientul nu are abonament smart activ." });

    const today = new Date().toISOString().slice(0, 10);
    if (membership.status !== "active") return res.json({ success: false, error: "Abonamentul nu este activ." });
    if (membership.endDate && membership.endDate < today) {
      await run("UPDATE smart_memberships SET status = 'expired', updatedAt = ? WHERE id = ?", [new Date().toISOString(), membership.id]);
      return res.json({ success: false, error: "Abonamentul este expirat." });
    }
    if (Number(membership.totalSessions || 0) > 0 && Number(membership.remainingSessions || 0) <= 0) {
      await run("UPDATE smart_memberships SET status = 'expired', updatedAt = ? WHERE id = ?", [new Date().toISOString(), membership.id]);
      return res.json({ success: false, error: "Clientul nu mai are ședințe disponibile." });
    }

    const alreadyInside = await get(
      "SELECT * FROM checkins WHERE clientId = ? AND status = 'inside'",
      [clientId]
    );

    if (alreadyInside) {
      return res.json({
        success: false,
        error: "Clientul este deja marcat prezent în sală.",
      });
    }

    const item = {
      id: uuid(),
      clientId,
      clientName: client.name,
      phone: client.phone || "",
      method,
      status: "inside",
      checkinAt: new Date().toISOString(),
    };

    await run(
      "INSERT INTO checkins (id, clientId, clientName, phone, method, status, checkinAt) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [item.id, item.clientId, item.clientName, item.phone, item.method, item.status, item.checkinAt]
    );

    let sessionsBefore = Number(membership.remainingSessions || 0);
    let sessionsAfter = sessionsBefore;
    if (Number(membership.totalSessions || 0) > 0) {
      sessionsAfter = Math.max(0, sessionsBefore - 1);
      await run("UPDATE smart_memberships SET remainingSessions = ?, status = CASE WHEN ? <= 0 THEN 'expired' ELSE status END, updatedAt = ? WHERE id = ?", [sessionsAfter, sessionsAfter, new Date().toISOString(), membership.id]);
      await run("INSERT INTO membership_usage (id, membershipId, clientName, action, sessionsBefore, sessionsAfter, notes, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [uuid(), membership.id, client.name, "checkin_consum", sessionsBefore, sessionsAfter, "Consum automat la QR check-in", new Date().toISOString()]);
    }

    res.json({ success: true, checkin: item, membership: { id: membership.id, sessionsBefore, sessionsAfter } });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.put("/api/checkins/:id/checkout", async (req, res) => {
  try {
    await run(
      "UPDATE checkins SET status = 'out', checkoutAt = ? WHERE id = ?",
      [new Date().toISOString(), req.params.id]
    );
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

/* PAYMENTS */

app.get("/api/payments", async (req, res) => {
  try {
    const rows = await all("SELECT * FROM payments ORDER BY date DESC, createdAt DESC");
    res.json(rows.map(mapPayment));
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/payments", async (req, res) => {
  try {
    const payment = {
      id: uuid(),
      clientName: clean(req.body.clientName),
      type: clean(req.body.type || "abonament"),
      amount: Number(req.body.amount || 0),
      method: clean(req.body.method || "Cash"),
      date: clean(req.body.date),
      notes: clean(req.body.notes),
      createdAt: new Date().toISOString(),
    };

    if (!payment.clientName || !payment.date || payment.amount <= 0) {
      return res.json({ success: false, error: "Completează clientul, data și suma." });
    }

    await run(
      "INSERT INTO payments (id, clientName, type, amount, method, date, notes, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [payment.id, payment.clientName, payment.type, payment.amount, payment.method, payment.date, payment.notes, payment.createdAt]
    );

    res.json({ success: true, payment });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.delete("/api/payments/:id", async (req, res) => {
  try {
    await run("DELETE FROM payments WHERE id = ?", [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

/* DEBTS */

app.get("/api/debts", async (req, res) => {
  try {
    const rows = await all("SELECT * FROM debts ORDER BY status ASC, dueDate ASC, createdAt DESC");
    res.json(rows.map(mapDebt));
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/debts", async (req, res) => {
  try {
    const debt = {
      id: uuid(),
      clientName: clean(req.body.clientName),
      amount: Number(req.body.amount || 0),
      dueDate: clean(req.body.dueDate),
      notes: clean(req.body.notes),
      status: "open",
      paidAt: "",
      createdAt: new Date().toISOString(),
    };

    if (!debt.clientName || debt.amount <= 0) {
      return res.json({ success: false, error: "Completează clientul și suma datorată." });
    }

    await run(
      "INSERT INTO debts (id, clientName, amount, dueDate, notes, status, paidAt, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [debt.id, debt.clientName, debt.amount, debt.dueDate, debt.notes, debt.status, debt.paidAt, debt.createdAt]
    );

    res.json({ success: true, debt });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.put("/api/debts/:id/pay", async (req, res) => {
  try {
    const debt = await get("SELECT * FROM debts WHERE id = ?", [req.params.id]);

    if (!debt) {
      return res.sendStatus(404);
    }

    await run(
      "UPDATE debts SET status = 'paid', paidAt = ? WHERE id = ?",
      [new Date().toISOString(), req.params.id]
    );

    const paymentId = uuid();

    await run(
      "INSERT INTO payments (id, clientName, type, amount, method, date, notes, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [
        paymentId,
        debt.clientName,
        "restanta",
        Number(debt.amount || 0),
        clean(req.body.method || "Cash"),
        clean(req.body.date || new Date().toISOString().slice(0, 10)),
        `Achitare restanță: ${clean(debt.notes)}`,
        new Date().toISOString(),
      ]
    );

    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.delete("/api/debts/:id", async (req, res) => {
  try {
    await run("DELETE FROM debts WHERE id = ?", [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

/* BACKUP */

app.post("/api/backup/import", async (req, res) => {
  try {
    const payload = req.body || {};

    if (Array.isArray(payload.users)) {
      await run("DELETE FROM users");
      for (const u of payload.users) {
        await run(
          "INSERT INTO users (id, name, username, password, role, createdAt) VALUES (?, ?, ?, ?, ?, ?)",
          [
            clean(u.id) || uuid(),
            clean(u.name),
            clean(u.username),
            String(u.password || "").startsWith("$2") ? clean(u.password) : await bcrypt.hash(clean(u.password || "1234"), 10),
            clean(u.role || "client"),
            clean(u.createdAt) || new Date().toISOString(),
          ]
        );
      }
    }

    if (Array.isArray(payload.appointments)) {
      await run("DELETE FROM appointments");
      for (const a of payload.appointments) {
        await run(
          `INSERT INTO appointments
          (id, name, phone, trainer, type, groupName, date, time, duration, price, paymentAccount, status, checkin, waitingList, participants, createdAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            clean(a.id) || uuid(),
            clean(a.name),
            clean(a.phone),
            clean(a.trainer),
            clean(a.type || "individual"),
            clean(a.groupName),
            clean(a.date),
            clean(a.time),
            Number(a.duration || 60),
            Number(a.price || 0),
            clean(a.paymentAccount || "Cash"),
            clean(a.status || "pending"),
            clean(a.checkin || "waiting"),
            a.waitingList ? 1 : 0,
            JSON.stringify(Array.isArray(a.participants) ? a.participants : []),
            clean(a.createdAt) || new Date().toISOString(),
          ]
        );
      }
    }

    if (Array.isArray(payload.memberships)) {
      await run("DELETE FROM memberships");
      for (const m of payload.memberships) {
        await run(
          "INSERT INTO memberships (id, clientName, type, total, remaining, expiry, status, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
          [
            clean(m.id) || uuid(),
            clean(m.clientName),
            clean(m.type),
            Number(m.total || 0),
            Number(m.remaining || 0),
            clean(m.expiry),
            clean(m.status || "active"),
            clean(m.createdAt) || new Date().toISOString(),
          ]
        );
      }
    }

    if (Array.isArray(payload.payments)) {
      await run("DELETE FROM payments");
      for (const p of payload.payments) {
        await run(
          "INSERT INTO payments (id, clientName, type, amount, method, date, notes, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
          [
            clean(p.id) || uuid(),
            clean(p.clientName),
            clean(p.type || "abonament"),
            Number(p.amount || 0),
            clean(p.method || "Cash"),
            clean(p.date),
            clean(p.notes),
            clean(p.createdAt) || new Date().toISOString(),
          ]
        );
      }
    }

    if (Array.isArray(payload.debts)) {
      await run("DELETE FROM debts");
      for (const d of payload.debts) {
        await run(
          "INSERT INTO debts (id, clientName, amount, dueDate, notes, status, paidAt, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
          [
            clean(d.id) || uuid(),
            clean(d.clientName),
            Number(d.amount || 0),
            clean(d.dueDate),
            clean(d.notes),
            clean(d.status || "open"),
            clean(d.paidAt),
            clean(d.createdAt) || new Date().toISOString(),
          ]
        );
      }
    }

    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

initDb().then(() => {
  
async function ensureColumn(table, column, definition) {
  try {
    const columns = await all(`PRAGMA table_info(${table})`);
    if (!columns.some((c) => c.name === column)) {
      await run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  } catch (e) {
    console.warn("Migration skipped:", table, column, e.message);
  }
}

async function runPublicBookingMigrations() {
  await ensureColumn("appointments", "email", "TEXT");
  await ensureColumn("appointments", "notes", "TEXT");
  await ensureColumn("appointments", "source", "TEXT DEFAULT 'admin'");
  await ensureColumn("appointments", "participantsJson", "TEXT DEFAULT '[]'");
}

runPublicBookingMigrations();


/* MOBILE PWA + PUSH REMINDERS */

async function createMobileTables() {
  await run(`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      userId TEXT,
      role TEXT,
      subscriptionJson TEXT NOT NULL,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS scheduled_notifications (
      id TEXT PRIMARY KEY,
      clientName TEXT,
      message TEXT,
      sendAt TEXT,
      status TEXT DEFAULT 'pending',
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

createMobileTables();

app.get("/api/mobile/status", async (req, res) => {
  try {
    const subscriptions = await all("SELECT * FROM push_subscriptions ORDER BY createdAt DESC");
    const scheduled = await all("SELECT * FROM scheduled_notifications ORDER BY createdAt DESC LIMIT 30");

    res.json({
      success: true,
      subscriptionsCount: subscriptions.length,
      scheduled,
      pushMode: "local-demo",
      note: "Notificările locale funcționează în browser. Push real extern necesită VAPID/web-push configurat.",
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/mobile/subscribe", async (req, res) => {
  try {
    const item = {
      id: uuid(),
      userId: clean(req.body.userId || ""),
      role: clean(req.body.role || ""),
      subscriptionJson: JSON.stringify(req.body.subscription || {}),
      createdAt: new Date().toISOString(),
    };

    await run(
      "INSERT INTO push_subscriptions (id, userId, role, subscriptionJson, createdAt) VALUES (?, ?, ?, ?, ?)",
      [item.id, item.userId, item.role, item.subscriptionJson, item.createdAt]
    );

    res.json({ success: true, subscription: item });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/mobile/schedule-notification", async (req, res) => {
  try {
    const delayMinutes = Math.max(1, Number(req.body.delayMinutes || 10));
    const sendAt = new Date(Date.now() + delayMinutes * 60 * 1000).toISOString();

    const item = {
      id: uuid(),
      clientName: clean(req.body.clientName),
      message: clean(req.body.message || "Nu uita de antrenamentul programat."),
      sendAt,
      status: "pending",
      createdAt: new Date().toISOString(),
    };

    await run(
      "INSERT INTO scheduled_notifications (id, clientName, message, sendAt, status, createdAt) VALUES (?, ?, ?, ?, ?, ?)",
      [item.id, item.clientName, item.message, item.sendAt, item.status, item.createdAt]
    );

    res.json({ success: true, notification: item });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.get("/api/mobile/due-notifications", async (req, res) => {
  try {
    const now = new Date().toISOString();

    const rows = await all(
      "SELECT * FROM scheduled_notifications WHERE status = 'pending' AND sendAt <= ? ORDER BY sendAt ASC",
      [now]
    );

    for (const row of rows) {
      await run("UPDATE scheduled_notifications SET status = 'sent' WHERE id = ?", [row.id]);
    }

    res.json({ success: true, notifications: rows });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});


/* VIDEO WORKOUT PLATFORM */

async function createVideoWorkoutTables() {
  await run(`
    CREATE TABLE IF NOT EXISTS video_workouts (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      category TEXT,
      level TEXT,
      url TEXT NOT NULL,
      description TEXT,
      clientName TEXT,
      views INTEGER DEFAULT 0,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP,
      updatedAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

createVideoWorkoutTables();

app.get("/api/video-workouts", async (req, res) => {
  try {
    const rows = await all("SELECT * FROM video_workouts ORDER BY createdAt DESC");
    res.json(rows);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/video-workouts", async (req, res) => {
  try {
    const item = {
      id: uuid(),
      title: clean(req.body.title),
      category: clean(req.body.category || "workout"),
      level: clean(req.body.level || "incepator"),
      url: clean(req.body.url),
      description: clean(req.body.description),
      clientName: clean(req.body.clientName),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    if (!item.title) return res.json({ success: false, error: "Completează titlul." });
    if (!item.url) return res.json({ success: false, error: "Completează link-ul video." });

    await run(
      `INSERT INTO video_workouts
      (id, title, category, level, url, description, clientName, views, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      [item.id, item.title, item.category, item.level, item.url, item.description, item.clientName, item.createdAt, item.updatedAt]
    );

    res.json({ success: true, video: item });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.put("/api/video-workouts/:id/view", async (req, res) => {
  try {
    await run("UPDATE video_workouts SET views = COALESCE(views, 0) + 1 WHERE id = ?", [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.delete("/api/video-workouts/:id", async (req, res) => {
  try {
    await run("DELETE FROM video_workouts WHERE id = ?", [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});


/* SUPPLEMENT STORE / E-COMMERCE */

async function createStoreTables() {
  await run(`
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT,
      price REAL DEFAULT 0,
      stock INTEGER DEFAULT 0,
      image TEXT,
      description TEXT,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP,
      updatedAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS promo_codes (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      discount REAL DEFAULT 0,
      active INTEGER DEFAULT 1,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS store_orders (
      id TEXT PRIMARY KEY,
      clientName TEXT,
      clientPhone TEXT,
      itemsJson TEXT,
      promoCode TEXT,
      discount REAL DEFAULT 0,
      total REAL DEFAULT 0,
      status TEXT DEFAULT 'pending',
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

createStoreTables();

app.get("/api/store/products", async (req, res) => {
  try {
    const rows = await all("SELECT * FROM products ORDER BY createdAt DESC");
    res.json(rows);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/store/products", async (req, res) => {
  try {
    const item = {
      id: uuid(),
      name: clean(req.body.name),
      category: clean(req.body.category || "protein"),
      price: Number(req.body.price || 0),
      stock: Number(req.body.stock || 0),
      image: clean(req.body.image),
      description: clean(req.body.description),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    if (!item.name) return res.json({ success: false, error: "Completează numele produsului." });

    await run(
      `INSERT INTO products (id, name, category, price, stock, image, description, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [item.id, item.name, item.category, item.price, item.stock, item.image, item.description, item.createdAt, item.updatedAt]
    );

    res.json({ success: true, product: item });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.delete("/api/store/products/:id", async (req, res) => {
  try {
    await run("DELETE FROM products WHERE id = ?", [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.get("/api/store/promos", async (req, res) => {
  try {
    res.json(await all("SELECT * FROM promo_codes ORDER BY createdAt DESC"));
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/store/promos", async (req, res) => {
  try {
    const item = {
      id: uuid(),
      code: clean(req.body.code).toUpperCase(),
      discount: Number(req.body.discount || 0),
    };

    if (!item.code) return res.json({ success: false, error: "Completează codul promo." });

    await run(
      "INSERT OR REPLACE INTO promo_codes (id, code, discount, active, createdAt) VALUES (?, ?, ?, 1, ?)",
      [item.id, item.code, item.discount, new Date().toISOString()]
    );

    res.json({ success: true, promo: item });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.get("/api/store/orders", async (req, res) => {
  try {
    const rows = await all("SELECT * FROM store_orders ORDER BY createdAt DESC");
    res.json(rows.map((r) => ({ ...r, items: JSON.parse(r.itemsJson || "[]") })));
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/store/orders", async (req, res) => {
  try {
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    if (!items.length) return res.json({ success: false, error: "Coșul este gol." });

    const products = await all("SELECT * FROM products");
    let subtotal = 0;

    for (const item of items) {
      const product = products.find((p) => p.id === item.productId);
      if (!product) return res.json({ success: false, error: "Produs inexistent." });

      const qty = Math.max(1, Number(item.qty || 1));
      if (Number(product.stock || 0) < qty) {
        return res.json({ success: false, error: `Stoc insuficient pentru ${product.name}.` });
      }

      subtotal += Number(product.price || 0) * qty;
    }

    const promoCode = clean(req.body.promoCode).toUpperCase();
    let discount = 0;

    if (promoCode) {
      const promo = await get("SELECT * FROM promo_codes WHERE code = ? AND active = 1", [promoCode]);
      if (promo) discount = Number(promo.discount || 0);
    }

    const total = Math.max(0, subtotal - subtotal * discount / 100);

    const order = {
      id: uuid(),
      clientName: clean(req.body.clientName),
      clientPhone: clean(req.body.clientPhone),
      items,
      promoCode,
      discount,
      total,
      status: "pending",
      createdAt: new Date().toISOString(),
    };

    await run(
      `INSERT INTO store_orders (id, clientName, clientPhone, itemsJson, promoCode, discount, total, status, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [order.id, order.clientName, order.clientPhone, JSON.stringify(items), order.promoCode, order.discount, order.total, order.status, order.createdAt]
    );

    for (const item of items) {
      await run("UPDATE products SET stock = stock - ? WHERE id = ?", [Math.max(1, Number(item.qty || 1)), item.productId]);
    }

    res.json({ success: true, order });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.put("/api/store/orders/:id/status", async (req, res) => {
  try {
    await run("UPDATE store_orders SET status = ? WHERE id = ?", [clean(req.body.status || "pending"), req.params.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});


/* AI NUTRITION SCANNER + BODY TRACKER */

async function createNutritionTables() {
  await run(`
    CREATE TABLE IF NOT EXISTS nutrition_entries (
      id TEXT PRIMARY KEY,
      clientName TEXT,
      foodName TEXT,
      barcode TEXT,
      calories REAL DEFAULT 0,
      protein REAL DEFAULT 0,
      carbs REAL DEFAULT 0,
      fat REAL DEFAULT 0,
      mealType TEXT,
      score INTEGER DEFAULT 0,
      date TEXT,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS body_entries (
      id TEXT PRIMARY KEY,
      clientName TEXT,
      weight REAL DEFAULT 0,
      bodyFat REAL DEFAULT 0,
      water REAL DEFAULT 0,
      date TEXT,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

createNutritionTables();

function nutritionScore(entry) {
  const calories = Number(entry.calories || 0);
  const protein = Number(entry.protein || 0);
  const carbs = Number(entry.carbs || 0);
  const fat = Number(entry.fat || 0);

  let score = 50;

  if (protein >= 25) score += 20;
  if (calories >= 250 && calories <= 700) score += 15;
  if (fat <= 25) score += 10;
  if (carbs <= 90) score += 5;

  if (calories > 900) score -= 15;
  if (protein < 10) score -= 10;

  return Math.max(0, Math.min(100, score));
}

app.post("/api/nutrition/estimate", async (req, res) => {
  try {
    const text = clean(req.body.foodName).toLowerCase();

    let estimate = {
      calories: 350,
      protein: 25,
      carbs: 35,
      fat: 10,
      note: "Estimare generală."
    };

    if (text.includes("pui") || text.includes("chicken")) {
      estimate = { calories: 420, protein: 45, carbs: 35, fat: 9, note: "Estimare pentru masă cu pui." };
    } else if (text.includes("orez") || text.includes("rice")) {
      estimate = { calories: 360, protein: 8, carbs: 75, fat: 2, note: "Estimare pentru orez." };
    } else if (text.includes("proteina") || text.includes("protein")) {
      estimate = { calories: 130, protein: 25, carbs: 3, fat: 2, note: "Estimare pentru shake proteic." };
    } else if (text.includes("salata") || text.includes("salad")) {
      estimate = { calories: 220, protein: 10, carbs: 18, fat: 12, note: "Estimare pentru salată." };
    } else if (text.includes("pizza")) {
      estimate = { calories: 850, protein: 35, carbs: 90, fat: 35, note: "Estimare pentru pizza." };
    }

    estimate.score = nutritionScore(estimate);

    res.json({ success: true, estimate });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.get("/api/nutrition/entries", async (req, res) => {
  try {
    const rows = await all("SELECT * FROM nutrition_entries ORDER BY date DESC, createdAt DESC");
    res.json(rows);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/nutrition/entries", async (req, res) => {
  try {
    const entry = {
      id: uuid(),
      clientName: clean(req.body.clientName),
      foodName: clean(req.body.foodName),
      barcode: clean(req.body.barcode),
      calories: Number(req.body.calories || 0),
      protein: Number(req.body.protein || 0),
      carbs: Number(req.body.carbs || 0),
      fat: Number(req.body.fat || 0),
      mealType: clean(req.body.mealType || "snack"),
      date: clean(req.body.date || new Date().toISOString().slice(0, 10)),
      createdAt: new Date().toISOString(),
    };

    entry.score = nutritionScore(entry);

    if (!entry.clientName) return res.json({ success: false, error: "Completează clientul." });
    if (!entry.foodName) return res.json({ success: false, error: "Completează produsul / masa." });

    await run(
      `INSERT INTO nutrition_entries
       (id, clientName, foodName, barcode, calories, protein, carbs, fat, mealType, score, date, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [entry.id, entry.clientName, entry.foodName, entry.barcode, entry.calories, entry.protein, entry.carbs, entry.fat, entry.mealType, entry.score, entry.date, entry.createdAt]
    );

    res.json({ success: true, entry });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.delete("/api/nutrition/entries/:id", async (req, res) => {
  try {
    await run("DELETE FROM nutrition_entries WHERE id = ?", [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.get("/api/body/entries", async (req, res) => {
  try {
    const rows = await all("SELECT * FROM body_entries ORDER BY date DESC, createdAt DESC");
    res.json(rows);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/body/entries", async (req, res) => {
  try {
    const entry = {
      id: uuid(),
      clientName: clean(req.body.clientName),
      weight: Number(req.body.weight || 0),
      bodyFat: Number(req.body.bodyFat || 0),
      water: Number(req.body.water || 0),
      date: clean(req.body.date || new Date().toISOString().slice(0, 10)),
      createdAt: new Date().toISOString(),
    };

    if (!entry.clientName) return res.json({ success: false, error: "Completează clientul." });

    await run(
      `INSERT INTO body_entries (id, clientName, weight, bodyFat, water, date, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [entry.id, entry.clientName, entry.weight, entry.bodyFat, entry.water, entry.date, entry.createdAt]
    );

    res.json({ success: true, entry });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});


/* AI BUSINESS AUTOMATION */

async function createBusinessAutomationTables() {
  await run(`
    CREATE TABLE IF NOT EXISTS marketing_campaigns (
      id TEXT PRIMARY KEY,
      title TEXT,
      type TEXT,
      message TEXT,
      target TEXT,
      status TEXT DEFAULT 'draft',
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

createBusinessAutomationTables();

function avg(numbers) {
  if (!numbers.length) return 0;
  return numbers.reduce((a, b) => a + Number(b || 0), 0) / numbers.length;
}

app.get("/api/business/insights", async (req, res) => {
  try {
    const appointments = await all("SELECT * FROM appointments ORDER BY date DESC");
    const users = await all("SELECT * FROM users");
    let orders = [];
    let nutrition = [];

    try { orders = await all("SELECT * FROM store_orders"); } catch (e) {}
    try { nutrition = await all("SELECT * FROM nutrition_entries"); } catch (e) {}

    const today = new Date().toISOString().slice(0, 10);
    const last30 = new Date();
    last30.setDate(last30.getDate() - 30);
    const last30Iso = last30.toISOString().slice(0, 10);

    const recentAppointments = appointments.filter(a => String(a.date || "") >= last30Iso);
    const completedAppointments = recentAppointments.filter(a => ["done", "confirmed", "checked_in"].includes(String(a.status || "")));
    const cancelledAppointments = recentAppointments.filter(a => ["cancelled", "absent"].includes(String(a.status || "")));

    const revenueAppointments = appointments.reduce((sum, a) => sum + Number(a.price || 0), 0);
    const revenueStore = orders
      .filter(o => String(o.status || "") !== "cancelled")
      .reduce((sum, o) => sum + Number(o.total || 0), 0);

    const clients = users.filter(u => String(u.role || "") === "client");
    const trainers = users.filter(u => String(u.role || "") === "trainer");

    const byClient = {};
    for (const a of appointments) {
      const name = String(a.name || "").trim();
      if (!name) continue;
      if (!byClient[name]) byClient[name] = [];
      byClient[name].push(a);
    }

    const churnRisk = Object.keys(byClient).map(name => {
      const rows = byClient[name].sort((a,b) => String(b.date || "").localeCompare(String(a.date || "")));
      const lastDate = rows[0]?.date || "";
      const daysInactive = lastDate ? Math.floor((new Date(today) - new Date(lastDate)) / 86400000) : 999;
      let risk = 0;
      if (daysInactive >= 30) risk += 70;
      else if (daysInactive >= 14) risk += 45;
      else if (daysInactive >= 7) risk += 20;
      if (rows.length <= 2) risk += 15;
      return { name, lastDate, daysInactive, risk: Math.min(100, risk) };
    }).filter(c => c.risk >= 40).sort((a,b) => b.risk - a.risk);

    const hourMap = {};
    for (const a of appointments) {
      const h = String(a.time || "").slice(0, 2);
      if (!h) continue;
      hourMap[h] = (hourMap[h] || 0) + 1;
    }

    const peakHours = Object.entries(hourMap)
      .map(([hour, count]) => ({ hour: `${hour}:00`, count }))
      .sort((a,b) => b.count - a.count)
      .slice(0, 5);

    const monthlyRevenue = revenueAppointments + revenueStore;
    const forecastNextMonth = monthlyRevenue * 1.12;
    const forecastConservative = monthlyRevenue * 0.92;

    const insights = [
      recentAppointments.length
        ? `În ultimele 30 de zile ai ${recentAppointments.length} programări.`
        : "Nu există încă suficiente programări recente pentru analiză.",
      cancelledAppointments.length
        ? `Ai ${cancelledAppointments.length} anulări/absențe recente. Merită un follow-up automat.`
        : "Nivelul de anulări pare bun momentan.",
      churnRisk.length
        ? `${churnRisk.length} clienți au risc de abandon și trebuie contactați.`
        : "Nu există clienți cu risc mare de abandon.",
      peakHours.length
        ? `Ora cea mai aglomerată este ${peakHours[0].hour}.`
        : "Nu există suficiente date pentru peak hours.",
      revenueStore > 0
        ? `Magazinul a generat ${revenueStore.toFixed(2)} lei. Poți face upsell către clienții activi.`
        : "Magazinul nu are încă venituri înregistrate."
    ];

    const recommendations = [
      "Trimite mesaj WhatsApp clienților inactivi de peste 14 zile.",
      "Creează o ofertă de reactivare pentru clienții cu risc mare.",
      "Promovează abonamentele premium către clienții cu frecvență mare.",
      "Adaugă sloturi extra în orele de vârf.",
      "Recomandă suplimente clienților care urmăresc proteinele în zona de nutriție."
    ];

    res.json({
      success: true,
      summary: {
        clients: clients.length,
        trainers: trainers.length,
        appointments30Days: recentAppointments.length,
        completed30Days: completedAppointments.length,
        cancelled30Days: cancelledAppointments.length,
        revenueAppointments,
        revenueStore,
        totalRevenue: revenueAppointments + revenueStore
      },
      forecast: {
        currentRevenue: monthlyRevenue,
        nextMonthOptimistic: forecastNextMonth,
        nextMonthConservative: forecastConservative
      },
      churnRisk,
      peakHours,
      insights,
      recommendations
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.get("/api/business/campaigns", async (req, res) => {
  try {
    res.json(await all("SELECT * FROM marketing_campaigns ORDER BY createdAt DESC"));
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/business/campaigns/auto", async (req, res) => {
  try {
    const id = uuid();
    const campaign = {
      id,
      title: "Campanie reactivare clienți inactivi",
      type: "retention",
      target: "Clienți inactivi 14+ zile",
      message: "Salut! Te așteptăm din nou la sală. Avem locuri disponibile săptămâna aceasta 💪",
      status: "draft",
      createdAt: new Date().toISOString()
    };

    await run(
      `INSERT INTO marketing_campaigns (id, title, type, message, target, status, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [campaign.id, campaign.title, campaign.type, campaign.message, campaign.target, campaign.status, campaign.createdAt]
    );

    res.json({ success: true, campaign });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});


/* MOBILE PUSH EXPERIENCE */

async function createMobilePushTables() {
  await run(`
    CREATE TABLE IF NOT EXISTS push_notifications (
      id TEXT PRIMARY KEY,
      title TEXT,
      message TEXT,
      target TEXT,
      status TEXT DEFAULT 'demo',
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS mobile_events (
      id TEXT PRIMARY KEY,
      type TEXT,
      payload TEXT,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

createMobilePushTables();

app.get("/api/mobile/status", async (req, res) => {
  try {
    const appointments = await all("SELECT * FROM appointments");
    const users = await all("SELECT * FROM users");
    let notifications = [];
    try { notifications = await all("SELECT * FROM push_notifications ORDER BY createdAt DESC LIMIT 20"); } catch(e) {}

    const today = new Date().toISOString().slice(0, 10);
    const todayAppointments = appointments.filter(a => String(a.date || "") === today);

    res.json({
      success: true,
      online: true,
      pwaReady: true,
      totalUsers: users.length,
      todayAppointments: todayAppointments.length,
      pendingNotifications: notifications.length,
      notifications
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/mobile/push-demo", async (req, res) => {
  try {
    const item = {
      id: uuid(),
      title: clean(req.body.title || "Fitness Scheduler"),
      message: clean(req.body.message || "Ai o notificare nouă."),
      target: clean(req.body.target || "all"),
      status: "demo",
      createdAt: new Date().toISOString()
    };

    await run(
      `INSERT INTO push_notifications (id, title, message, target, status, createdAt)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [item.id, item.title, item.message, item.target, item.status, item.createdAt]
    );

    res.json({ success: true, notification: item });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/mobile/event", async (req, res) => {
  try {
    const item = {
      id: uuid(),
      type: clean(req.body.type || "event"),
      payload: JSON.stringify(req.body.payload || {}),
      createdAt: new Date().toISOString()
    };

    await run(
      "INSERT INTO mobile_events (id, type, payload, createdAt) VALUES (?, ?, ?, ?)",
      [item.id, item.type, item.payload, item.createdAt]
    );

    res.json({ success: true, event: item });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});


/* SAAS COMMERCIAL VERSION */
async function createSaasTables(){
 await run(`CREATE TABLE IF NOT EXISTS saas_settings (key TEXT PRIMARY KEY,value TEXT,updatedAt TEXT DEFAULT CURRENT_TIMESTAMP)`);
 await run(`CREATE TABLE IF NOT EXISTS audit_logs (id TEXT PRIMARY KEY,action TEXT,details TEXT,user TEXT,createdAt TEXT DEFAULT CURRENT_TIMESTAMP)`);
 await run(`CREATE TABLE IF NOT EXISTS backups (id TEXT PRIMARY KEY,filename TEXT,size INTEGER DEFAULT 0,createdAt TEXT DEFAULT CURRENT_TIMESTAMP)`);
 const l=await get("SELECT * FROM saas_settings WHERE key=?",["license"]);
 if(!l){const s=new Date(),e=new Date();e.setDate(e.getDate()+14);await run("INSERT INTO saas_settings (key,value,updatedAt) VALUES (?,?,?)",["license",JSON.stringify({plan:"trial",status:"active",trialStart:s.toISOString(),trialEnd:e.toISOString(),features:["appointments","clients","calendar","reports"]}),new Date().toISOString()]);}
 const b=await get("SELECT * FROM saas_settings WHERE key=?",["branding"]);
 if(!b){await run("INSERT INTO saas_settings (key,value,updatedAt) VALUES (?,?,?)",["branding",JSON.stringify({gymName:"Fitness Scheduler Pro",logoUrl:"",primaryColor:"#bef264",accentColor:"#22c55e"}),new Date().toISOString()]);}
}
createSaasTables();
async function audit(action,details={},user="system"){try{await run("INSERT INTO audit_logs (id,action,details,user,createdAt) VALUES (?,?,?,?,?)",[uuid(),action,JSON.stringify(details),user,new Date().toISOString()]);}catch(e){}}
function planFeatures(plan){const c=["appointments","clients","calendar"];if(plan==="basic")return[...c,"reports"];if(plan==="pro")return[...c,"reports","crm","payments","analytics","notifications"];if(plan==="premium")return[...c,"reports","crm","payments","analytics","notifications","ai","pwa","nutrition","store","business_automation"];return c;}
app.get("/api/saas/status",async(req,res)=>{try{const lr=await get("SELECT * FROM saas_settings WHERE key=?",["license"]),br=await get("SELECT * FROM saas_settings WHERE key=?",["branding"]);const license=JSON.parse(lr?.value||"{}"),branding=JSON.parse(br?.value||"{}");const now=new Date(),te=license.trialEnd?new Date(license.trialEnd):null;const trialDaysLeft=te?Math.max(0,Math.ceil((te-now)/86400000)):0;if(license.plan==="trial"&&te&&now>te)license.status="expired";const users=await all("SELECT * FROM users"),appointments=await all("SELECT * FROM appointments");let orders=[];try{orders=await all("SELECT * FROM store_orders")}catch(e){}res.json({success:true,license,branding,trialDaysLeft,usage:{users:users.length,appointments:appointments.length,orders:orders.length,storageMode:"SQLite local",locationMode:"single-location"}})}catch(e){res.status(500).json({success:false,error:e.message})}});
app.post("/api/saas/plan",async(req,res)=>{try{const plan=clean(req.body.plan||"trial");const license={plan,status:"active",activatedAt:new Date().toISOString(),features:planFeatures(plan)};await run("INSERT OR REPLACE INTO saas_settings (key,value,updatedAt) VALUES (?,?,?)",["license",JSON.stringify(license),new Date().toISOString()]);await audit("plan_changed",{plan});res.json({success:true,license})}catch(e){res.status(500).json({success:false,error:e.message})}});
app.post("/api/saas/branding",async(req,res)=>{try{const branding={gymName:clean(req.body.gymName||"Fitness Scheduler Pro"),logoUrl:clean(req.body.logoUrl||""),primaryColor:clean(req.body.primaryColor||"#bef264"),accentColor:clean(req.body.accentColor||"#22c55e")};await run("INSERT OR REPLACE INTO saas_settings (key,value,updatedAt) VALUES (?,?,?)",["branding",JSON.stringify(branding),new Date().toISOString()]);await audit("branding_updated",branding);res.json({success:true,branding})}catch(e){res.status(500).json({success:false,error:e.message})}});
app.post("/api/saas/onboarding",async(req,res)=>{try{const data={gymName:clean(req.body.gymName),ownerName:clean(req.body.ownerName),phone:clean(req.body.phone),plan:clean(req.body.plan||"trial"),completedAt:new Date().toISOString()};await run("INSERT OR REPLACE INTO saas_settings (key,value,updatedAt) VALUES (?,?,?)",["onboarding",JSON.stringify(data),new Date().toISOString()]);await audit("onboarding_completed",data);res.json({success:true,onboarding:data})}catch(e){res.status(500).json({success:false,error:e.message})}});
app.get("/api/saas/audit",async(req,res)=>{try{res.json(await all("SELECT * FROM audit_logs ORDER BY createdAt DESC LIMIT 100"))}catch(e){res.status(500).json({success:false,error:e.message})}});
app.get("/api/saas/export",async(req,res)=>{try{const payload={exportedAt:new Date().toISOString(),users:await all("SELECT * FROM users"),appointments:await all("SELECT * FROM appointments"),auditLogs:await all("SELECT * FROM audit_logs ORDER BY createdAt DESC"),saasSettings:await all("SELECT * FROM saas_settings")};await audit("full_data_export",{});res.json({success:true,data:payload})}catch(e){res.status(500).json({success:false,error:e.message})}});
app.post("/api/saas/backup",async(req,res)=>{try{const backupDir=path.join(__dirname,"backups");if(!fs.existsSync(backupDir))fs.mkdirSync(backupDir);const filename=`backup-${Date.now()}.json`,filePath=path.join(backupDir,filename);const payload={createdAt:new Date().toISOString(),users:await all("SELECT * FROM users"),appointments:await all("SELECT * FROM appointments"),saasSettings:await all("SELECT * FROM saas_settings")};fs.writeFileSync(filePath,JSON.stringify(payload,null,2));const stat=fs.statSync(filePath);await run("INSERT INTO backups (id,filename,size,createdAt) VALUES (?,?,?,?)",[uuid(),filename,stat.size,new Date().toISOString()]);await audit("backup_created",{filename,size:stat.size});res.json({success:true,filename,size:stat.size})}catch(e){res.status(500).json({success:false,error:e.message})}});


/* AI BODY SCANNER + TRANSFORMATION SYSTEM */

async function createBodyScannerTables() {
  await run(`
    CREATE TABLE IF NOT EXISTS body_scans (
      id TEXT PRIMARY KEY,
      clientName TEXT,
      photoData TEXT,
      weight REAL DEFAULT 0,
      bodyFat REAL DEFAULT 0,
      chest REAL DEFAULT 0,
      waist REAL DEFAULT 0,
      arm REAL DEFAULT 0,
      thigh REAL DEFAULT 0,
      notes TEXT,
      aiScore REAL DEFAULT 0,
      aiAnalysis TEXT,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

createBodyScannerTables();

function calculatePhysiqueScore(scan) {
  let score = 50;

  const weight = Number(scan.weight || 0);
  const bodyFat = Number(scan.bodyFat || 0);
  const waist = Number(scan.waist || 0);
  const chest = Number(scan.chest || 0);
  const arm = Number(scan.arm || 0);
  const thigh = Number(scan.thigh || 0);

  if (bodyFat > 0 && bodyFat <= 15) score += 20;
  else if (bodyFat > 15 && bodyFat <= 22) score += 12;
  else if (bodyFat > 22 && bodyFat <= 30) score += 4;
  else if (bodyFat > 30) score -= 8;

  if (chest && waist && chest > waist) score += 12;
  if (arm >= 35) score += 6;
  if (thigh >= 55) score += 6;
  if (weight > 0) score += 4;

  return Math.max(0, Math.min(100, Math.round(score)));
}

function generateBodyAnalysis(scan, previous = null) {
  const score = calculatePhysiqueScore(scan);
  const bodyFat = Number(scan.bodyFat || 0);
  const weight = Number(scan.weight || 0);
  const waist = Number(scan.waist || 0);

  const insights = [];

  insights.push(`Physique score estimativ: ${score}/100.`);

  if (bodyFat) {
    if (bodyFat <= 15) insights.push("Nivelul de definire pare foarte bun. Se poate lucra pe masă musculară controlată.");
    else if (bodyFat <= 22) insights.push("Compoziția corporală este într-o zonă bună pentru recompoziție.");
    else insights.push("Prioritatea recomandată este reducerea procentului de grăsime corporală.");
  }

  if (previous) {
    const dw = weight - Number(previous.weight || 0);
    const dWaist = waist - Number(previous.waist || 0);

    if (dw < 0) insights.push(`Greutatea a scăzut cu ${Math.abs(dw).toFixed(1)} kg față de scanarea anterioară.`);
    if (dw > 0) insights.push(`Greutatea a crescut cu ${dw.toFixed(1)} kg față de scanarea anterioară.`);
    if (dWaist < 0) insights.push(`Talia a scăzut cu ${Math.abs(dWaist).toFixed(1)} cm, semn bun pentru progres.`);
    if (dWaist > 0) insights.push(`Talia a crescut cu ${dWaist.toFixed(1)} cm. Verifică nutriția și retenția de apă.`);
  }

  insights.push("Recomandare: 3-4 antrenamente/săptămână, progresie controlată și tracking nutrițional constant.");
  insights.push("Analiza este orientativă, nu medicală.");

  return insights.join(" ");
}

app.get("/api/body-scans", async (req, res) => {
  try {
    res.json(await all("SELECT * FROM body_scans ORDER BY createdAt DESC"));
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/body-scans", async (req, res) => {
  try {
    const clientName = clean(req.body.clientName);
    const previous = await get(
      "SELECT * FROM body_scans WHERE clientName = ? ORDER BY createdAt DESC LIMIT 1",
      [clientName]
    );

    const scan = {
      id: uuid(),
      clientName,
      photoData: req.body.photoData || "",
      weight: Number(req.body.weight || 0),
      bodyFat: Number(req.body.bodyFat || 0),
      chest: Number(req.body.chest || 0),
      waist: Number(req.body.waist || 0),
      arm: Number(req.body.arm || 0),
      thigh: Number(req.body.thigh || 0),
      notes: clean(req.body.notes),
      createdAt: new Date().toISOString()
    };

    scan.aiScore = calculatePhysiqueScore(scan);
    scan.aiAnalysis = generateBodyAnalysis(scan, previous);

    await run(
      `INSERT INTO body_scans
      (id, clientName, photoData, weight, bodyFat, chest, waist, arm, thigh, notes, aiScore, aiAnalysis, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [scan.id, scan.clientName, scan.photoData, scan.weight, scan.bodyFat, scan.chest, scan.waist, scan.arm, scan.thigh, scan.notes, scan.aiScore, scan.aiAnalysis, scan.createdAt]
    );

    res.json({ success: true, scan });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/body-scans/ai-preview", async (req, res) => {
  try {
    const scan = req.body || {};
    const previous = await get(
      "SELECT * FROM body_scans WHERE clientName = ? ORDER BY createdAt DESC LIMIT 1",
      [clean(scan.clientName)]
    );

    res.json({
      success: true,
      score: calculatePhysiqueScore(scan),
      analysis: generateBodyAnalysis(scan, previous),
      recommendations: [
        "Menține un deficit caloric moderat dacă obiectivul este definirea.",
        "Crește treptat volumul pentru grupele musculare rămase în urmă.",
        "Fă poze în aceleași condiții de lumină o dată la 2-4 săptămâni.",
        "Combină analiza cu măsurători reale și progres în antrenament."
      ]
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});


/* SOCIAL FITNESS PLATFORM */

async function createSocialFitnessTables() {
  await run(`
    CREATE TABLE IF NOT EXISTS social_posts (
      id TEXT PRIMARY KEY,
      author TEXT,
      type TEXT,
      text TEXT,
      likes INTEGER DEFAULT 0,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS social_comments (
      id TEXT PRIMARY KEY,
      postId TEXT,
      author TEXT,
      text TEXT,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS fitness_challenges (
      id TEXT PRIMARY KEY,
      title TEXT,
      description TEXT,
      goal REAL DEFAULT 0,
      unit TEXT,
      endDate TEXT,
      status TEXT DEFAULT 'active',
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS challenge_progress (
      id TEXT PRIMARY KEY,
      challengeId TEXT,
      clientName TEXT,
      value REAL DEFAULT 0,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS client_badges (
      id TEXT PRIMARY KEY,
      clientName TEXT,
      badge TEXT,
      reason TEXT,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

createSocialFitnessTables();

app.get("/api/social/summary", async (req, res) => {
  try {
    const posts = await all("SELECT * FROM social_posts ORDER BY createdAt DESC LIMIT 100");
    const comments = await all("SELECT * FROM social_comments ORDER BY createdAt DESC LIMIT 200");
    const challenges = await all("SELECT * FROM fitness_challenges ORDER BY createdAt DESC LIMIT 50");
    const progress = await all("SELECT * FROM challenge_progress ORDER BY createdAt DESC LIMIT 200");
    const badges = await all("SELECT * FROM client_badges ORDER BY createdAt DESC LIMIT 100");

    const appointments = await all("SELECT * FROM appointments");
    const leaderboardMap = {};

    appointments.forEach(a => {
      const name = a.name || "Client";
      if (!leaderboardMap[name]) leaderboardMap[name] = { clientName: name, points: 0, checkins: 0 };
      leaderboardMap[name].points += 5;
      if (String(a.status || "").includes("done") || String(a.checkin || "").includes("checked")) {
        leaderboardMap[name].points += 10;
        leaderboardMap[name].checkins += 1;
      }
    });

    progress.forEach(p => {
      const name = p.clientName || "Client";
      if (!leaderboardMap[name]) leaderboardMap[name] = { clientName: name, points: 0, checkins: 0 };
      leaderboardMap[name].points += Number(p.value || 0);
    });

    const leaderboard = Object.values(leaderboardMap)
      .sort((a, b) => b.points - a.points)
      .slice(0, 20);

    res.json({
      success: true,
      posts,
      comments,
      challenges,
      progress,
      badges,
      leaderboard,
      analytics: {
        posts: posts.length,
        comments: comments.length,
        challenges: challenges.length,
        likes: posts.reduce((s, p) => s + Number(p.likes || 0), 0),
        activeChallenges: challenges.filter(c => c.status === "active").length
      }
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/social/posts", async (req, res) => {
  try {
    const post = {
      id: uuid(),
      author: clean(req.body.author || "Admin"),
      type: clean(req.body.type || "announcement"),
      text: clean(req.body.text),
      likes: 0,
      createdAt: new Date().toISOString()
    };

    if (!post.text) {
      return res.json({ success: false, error: "Postarea este goală." });
    }

    await run(
      "INSERT INTO social_posts (id, author, type, text, likes, createdAt) VALUES (?, ?, ?, ?, ?, ?)",
      [post.id, post.author, post.type, post.text, post.likes, post.createdAt]
    );

    res.json({ success: true, post });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/social/posts/:id/like", async (req, res) => {
  try {
    await run("UPDATE social_posts SET likes = COALESCE(likes, 0) + 1 WHERE id = ?", [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/social/posts/:id/comments", async (req, res) => {
  try {
    const comment = {
      id: uuid(),
      postId: req.params.id,
      author: clean(req.body.author || "Client"),
      text: clean(req.body.text),
      createdAt: new Date().toISOString()
    };

    await run(
      "INSERT INTO social_comments (id, postId, author, text, createdAt) VALUES (?, ?, ?, ?, ?)",
      [comment.id, comment.postId, comment.author, comment.text, comment.createdAt]
    );

    res.json({ success: true, comment });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/social/challenges", async (req, res) => {
  try {
    const challenge = {
      id: uuid(),
      title: clean(req.body.title),
      description: clean(req.body.description),
      goal: Number(req.body.goal || 0),
      unit: clean(req.body.unit),
      endDate: clean(req.body.endDate),
      status: "active",
      createdAt: new Date().toISOString()
    };

    if (!challenge.title) {
      return res.json({ success: false, error: "Titlul challenge-ului este obligatoriu." });
    }

    await run(
      "INSERT INTO fitness_challenges (id, title, description, goal, unit, endDate, status, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [challenge.id, challenge.title, challenge.description, challenge.goal, challenge.unit, challenge.endDate, challenge.status, challenge.createdAt]
    );

    res.json({ success: true, challenge });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post("/api/social/challenges/:id/progress", async (req, res) => {
  try {
    const item = {
      id: uuid(),
      challengeId: req.params.id,
      clientName: clean(req.body.clientName),
      value: Number(req.body.value || 0),
      createdAt: new Date().toISOString()
    };

    await run(
      "INSERT INTO challenge_progress (id, challengeId, clientName, value, createdAt) VALUES (?, ?, ?, ?, ?)",
      [item.id, item.challengeId, item.clientName, item.value, item.createdAt]
    );

    if (item.value >= 100) {
      await run(
        "INSERT INTO client_badges (id, clientName, badge, reason, createdAt) VALUES (?, ?, ?, ?, ?)",
        [uuid(), item.clientName, "Challenge Champion", "A atins un obiectiv important într-un challenge.", new Date().toISOString()]
      );
    }

    res.json({ success: true, progress: item });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});


/* SMART GYM IOT + ACCESS CONTROL */

const iotFile = path.join(dataDir, "smart-gym-iot.json");
const accessFile = path.join(dataDir, "access-logs.json");
const occupancyFile = path.join(dataDir, "occupancy.json");
const equipmentFile = path.join(dataDir, "equipment-usage.json");
const lockersFile = path.join(dataDir, "smart-lockers.json");

app.get("/api/iot/summary", (req, res) => {
  const devices = readJson(iotFile, []);
  const accessLogs = readJson(accessFile, []);
  const occupancy = readJson(occupancyFile, [{ current: 0, max: 100, updatedAt: new Date().toISOString() }])[0];
  const equipment = readJson(equipmentFile, []);
  const lockers = readJson(lockersFile, []);

  res.json({
    success: true,
    devices,
    accessLogs: accessLogs.slice(-100).reverse(),
    occupancy,
    equipment,
    lockers,
    analytics: {
      onlineDevices: devices.filter(d => d.status === "online").length,
      totalDevices: devices.length,
      todayAccess: accessLogs.filter(a => String(a.createdAt || "").slice(0,10) === new Date().toISOString().slice(0,10)).length,
      occupiedLockers: lockers.filter(l => l.status === "occupied").length,
      alerts: devices.filter(d => d.status === "alert").length
    }
  });
});

app.post("/api/iot/devices", (req, res) => {
  const devices = readJson(iotFile, []);
  const device = {
    id: uuid(),
    name: clean(req.body.name),
    type: clean(req.body.type || "sensor"),
    status: clean(req.body.status || "online"),
    lastPing: new Date().toISOString()
  };

  if (!device.name) return res.json({ success: false, error: "Numele device-ului este obligatoriu." });

  devices.push(device);
  writeJson(iotFile, devices);
  res.json({ success: true, device });
});

app.post("/api/iot/access/validate", (req, res) => {
  const logs = readJson(accessFile, []);
  const clientName = clean(req.body.clientName);
  const code = clean(req.body.code);
  const method = clean(req.body.method || "qr");

  const allowed = Boolean(clientName && code);
  const log = {
    id: uuid(),
    clientName,
    code,
    method,
    allowed,
    reason: allowed ? "Acces permis" : "Acces respins: lipsesc datele",
    createdAt: new Date().toISOString()
  };

  logs.push(log);
  writeJson(accessFile, logs);

  res.json({ success: true, access: log });
});

app.post("/api/iot/access/generate", (req, res) => {
  const clientName = clean(req.body.clientName || "Client");
  const code = "GYM-" + crypto.randomBytes(4).toString("hex").toUpperCase();

  res.json({
    success: true,
    clientName,
    code,
    qrPayload: JSON.stringify({ clientName, code, type: "gym-access" })
  });
});

app.post("/api/iot/occupancy", (req, res) => {
  const item = {
    current: Number(req.body.current || 0),
    max: Number(req.body.max || 100),
    updatedAt: new Date().toISOString()
  };

  writeJson(occupancyFile, [item]);
  res.json({ success: true, occupancy: item });
});

app.post("/api/iot/equipment", (req, res) => {
  const rows = readJson(equipmentFile, []);
  const name = clean(req.body.name);
  const usage = Number(req.body.usage || 0);

  if (!name) return res.json({ success: false, error: "Numele aparatului este obligatoriu." });

  const existing = rows.find(r => r.name.toLowerCase() === name.toLowerCase());
  if (existing) {
    existing.usage = usage;
    existing.updatedAt = new Date().toISOString();
  } else {
    rows.push({ id: uuid(), name, usage, updatedAt: new Date().toISOString() });
  }

  writeJson(equipmentFile, rows);
  res.json({ success: true });
});

app.post("/api/iot/lockers", (req, res) => {
  const rows = readJson(lockersFile, []);
  const number = clean(req.body.number);
  const status = clean(req.body.status || "free");

  if (!number) return res.json({ success: false, error: "Numărul lockerului este obligatoriu." });

  const existing = rows.find(r => r.number === number);
  if (existing) {
    existing.status = status;
    existing.updatedAt = new Date().toISOString();
  } else {
    rows.push({ id: uuid(), number, status, updatedAt: new Date().toISOString() });
  }

  writeJson(lockersFile, rows);
  res.json({ success: true });
});

app.listen(PORT, () => console.log(`Server SQLite pornit pe http://localhost:${PORT}`));
});
