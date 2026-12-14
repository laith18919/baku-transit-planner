const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const csv = require('csv-parser');
const sqlite3 = require('sqlite3').verbose();

const app = express();
const PORT = process.env.PORT || 3000;
const DB_PATH = path.join(__dirname, 'baku_transit.db');

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'client')));

const METRO_LINES = {
  red: ['Icherisheher', 'Sahil', '28 May', 'Ganjlik', 'Nariman Narimanov', 'Bakmil', 'Ulduz', 'Koroglu', 'Qara Qarayev', 'Neftchilar', 'Xalqlar Dostlugu', 'Ahmadli', 'Hazi Aslanov'],
  green: ['Darnagul', 'Azadliq Prospekti', 'Nasimi', 'Memar Ajami', '20 Yanvar', 'Inshaatchilar', 'Elmlar Akademiyasi', 'Nizami', '28 May', 'Jafar Jabbarli', 'Khatai'],
  purple: ['Khojasan', 'Avtovagzal', 'Memar Ajami', '8 Noyabr']
};

const METRO_COORDS = {
  'Icherisheher': { lat: 40.3656, lon: 49.8322 },
  'Sahil': { lat: 40.3728, lon: 49.8397 },
  '28 May': { lat: 40.3798, lon: 49.8482 },
  'Ganjlik': { lat: 40.4004, lon: 49.8515 },
  'Nariman Narimanov': { lat: 40.4226, lon: 49.8717 },
  'Bakmil': { lat: 40.4295, lon: 49.8878 },
  'Ulduz': { lat: 40.4281, lon: 49.8981 },
  'Koroglu': { lat: 40.4216, lon: 49.9306 },
  'Qara Qarayev': { lat: 40.4158, lon: 49.9412 },
  'Neftchilar': { lat: 40.4112, lon: 49.9547 },
  'Xalqlar Dostlugu': { lat: 40.4044, lon: 49.9685 },
  'Ahmadli': { lat: 40.3886, lon: 49.9548 },
  'Hazi Aslanov': { lat: 40.3765, lon: 49.9543 },
  'Darnagul': { lat: 40.4316, lon: 49.8548 },
  'Azadliq Prospekti': { lat: 40.4235, lon: 49.8465 },
  'Nasimi': { lat: 40.4152, lon: 49.8321 },
  'Memar Ajami': { lat: 40.4117, lon: 49.8128 },
  '20 Yanvar': { lat: 40.4052, lon: 49.8055 },
  'Inshaatchilar': { lat: 40.3895, lon: 49.8041 },
  'Elmlar Akademiyasi': { lat: 40.3752, lon: 49.8152 },
  'Nizami': { lat: 40.3788, lon: 49.8296 },
  'Jafar Jabbarli': { lat: 40.3797, lon: 49.8485 },
  'Khatai': { lat: 40.3845, lon: 49.8726 },
  'Khojasan': { lat: 40.4268, lon: 49.7662 },
  'Avtovagzal': { lat: 40.4258, lon: 49.7966 },
  '8 Noyabr': { lat: 40.3982, lon: 49.8186 }
};

const db = new sqlite3.Database(DB_PATH);

function initDb() {
  return new Promise((resolve, reject) => {
    db.run(
      `CREATE TABLE IF NOT EXISTS stops (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        mode TEXT NOT NULL,
        line_name TEXT,
        lat REAL NOT NULL,
        lon REAL NOT NULL
      )`,
      (err) => (err ? reject(err) : resolve())
    );
  });
}

function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });
}

function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
}

function walkFiles(dir, depth = 0) {
  const out = [];
  if (depth > 3 || !fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, depth + 1));
    else out.push(full);
  }
  return out;
}

function collectArrays(node, acc = []) {
  if (!node || typeof node !== 'object') return acc;
  if (Array.isArray(node)) {
    if (node.length > 0 && typeof node[0] === 'object') acc.push(node);
    return acc;
  }
  for (const v of Object.values(node)) collectArrays(v, acc);
  return acc;
}

function pickLatLon(a, b) {
  const n1 = parseFloat(String(a ?? '').replace(',', '.').trim());
  const n2 = parseFloat(String(b ?? '').replace(',', '.').trim());
  if (Number.isNaN(n1) || Number.isNaN(n2)) return null;
  if (n1 >= 39.5 && n1 <= 41.5 && n2 >= 48.5 && n2 <= 51.0) return { lat: n1, lon: n2 };
  if (n2 >= 39.5 && n2 <= 41.5 && n1 >= 48.5 && n1 <= 51.0) return { lat: n2, lon: n1 };
  return null;
}

function parseRecord(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const c = obj.coordinates || obj.coord || obj.location || {};
  const vals = Object.values(obj);
  const name = String(
    obj.name || obj.stop_name || obj.stopName || obj.StopName || obj.AD || obj.ad || obj.title || ''
  ).trim();

  let coords = pickLatLon(
    c.lat ?? c.latitude ?? obj.lat ?? obj.latitude ?? obj.LATITUDE,
    c.lon ?? c.lng ?? c.longitude ?? obj.lon ?? obj.lng ?? obj.longitude ?? obj.LONGITUDE
  );

  if (!coords) {
    for (let i = 0; i < vals.length - 1; i++) {
      coords = pickLatLon(vals[i], vals[i + 1]);
      if (coords) break;
    }
  }

  const lineName = String(obj.route || obj.line || obj.routes || obj.Tip || obj.tip || 'BakuBus').trim();
  if (!name || !coords) return null;
  return { name, mode: 'bus', line_name: lineName, lat: coords.lat, lon: coords.lon };
}

function parseCsv(filePath) {
  return new Promise((resolve) => {
    const rows = [];
    fs.createReadStream(filePath)
      .pipe(
        csv({
          mapHeaders: ({ header, index }) => {
            const clean = header.replace(/^\uFEFF/, '').trim().toLowerCase();
            return clean === 'id' ? `id_${index}` : clean;
          }
        })
      )
      .on('data', (row) => {
        const s = parseRecord(row);
        if (s) rows.push(s);
      })
      .on('end', () => resolve(rows))
      .on('error', () => resolve([]));
  });
}

async function scanAllBusStops() {
  const files = walkFiles(__dirname);
  const all = [];
  for (const f of files) {
    const low = f.toLowerCase();
    if (low.endsWith('.json') && !low.includes('package')) {
      try {
        const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
        for (const arr of collectArrays(parsed)) {
          for (const item of arr) {
            const s = parseRecord(item);
            if (s) all.push(s);
          }
        }
      } catch (_) {}
    } else if (low.endsWith('.csv')) {
      const csvRows = await parseCsv(f);
      all.push(...csvRows);
    }
  }

  const unique = [];
  const seen = new Set();
  for (const s of all) {
    const k = `${s.name.toLowerCase()}|${s.lat.toFixed(5)}|${s.lon.toFixed(5)}`;
    if (!seen.has(k)) {
      seen.add(k);
      unique.push(s);
    }
  }
  return unique;
}

async function getBusStops() {
  const rows = await dbAll("SELECT * FROM stops WHERE LOWER(mode) = 'bus' ORDER BY name ASC");
  if (rows.length > 0) return rows.map((r) => ({ ...r, mode: 'bus' }));

  const scanned = await scanAllBusStops();
  for (const s of scanned) {
    await dbRun('INSERT INTO stops (name, mode, line_name, lat, lon) VALUES (?, ?, ?, ?, ?)', [
      s.name,
      'bus',
      s.line_name,
      s.lat,
      s.lon
    ]);
  }
  const after = await dbAll("SELECT * FROM stops WHERE LOWER(mode) = 'bus' ORDER BY name ASC");
  if (after.length > 0) return after.map((r) => ({ ...r, mode: 'bus' }));
  return scanned.map((s, i) => ({ id: `bus_${i + 1}`, ...s }));
}

async function seedDatabase() {
  await initDb();
  const metroRows = await dbAll("SELECT COUNT(*) AS count FROM stops WHERE LOWER(mode) = 'metro'");
  if (metroRows[0].count === 0) {
    for (const [lineName, stations] of Object.entries(METRO_LINES)) {
      for (const station of stations) {
        const coords = METRO_COORDS[station];
        if (coords) {
          await dbRun('INSERT INTO stops (name, mode, line_name, lat, lon) VALUES (?, ?, ?, ?, ?)', [
            station,
            'metro',
            lineName,
            coords.lat,
            coords.lon
          ]);
        }
      }
    }
  }
  const buses = await getBusStops();
  console.log(`Bus stops active: ${buses.length}`);
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getCurrentMinutes() {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

function formatMinutes(totalMins) {
  const wrapped = ((Math.round(totalMins) % 1440) + 1440) % 1440;
  const h = String(Math.floor(wrapped / 60)).padStart(2, '0');
  const m = String(wrapped % 60).padStart(2, '0');
  return `${h}:${m}`;
}

function isPeakHour(mins) {
  return (mins >= 480 && mins <= 600) || (mins >= 1050 && mins <= 1200);
}

function getPreferenceMultiplier(walkPref, crowdPref, mins, edgeType) {
  const alphaMap = { off: 0, low: 0.2, medium: 0.5, high: 1.0 };
  const betaMap = { off: 0, low: 0.15, medium: 0.4, high: 0.85 };
  const alpha = alphaMap[walkPref] ?? 0;
  const beta = betaMap[crowdPref] ?? 0;
  const pWalk = edgeType === 'walk' ? 1.0 : 0.0;
  const pCrowd = edgeType === 'walk' ? 0.1 : isPeakHour(mins) ? 0.9 : 0.35;
  return 1 + alpha * pWalk + beta * pCrowd;
}

function buildGraph(stops, modeFilter) {
  const filteredStops =
    !modeFilter || modeFilter === 'all'
      ? stops
      : stops.filter((s) => (s.mode || '').toLowerCase() === modeFilter.toLowerCase());

  const adj = new Map();
  for (const s of filteredStops) adj.set(s.id, []);

  const addEdge = (fromId, toId, distKm, edgeType) => {
    if (!adj.has(fromId) || !adj.has(toId) || fromId === toId) return;
    adj.get(fromId).push({ to: toId, distKm, edgeType });
  };

  for (const stations of Object.values(METRO_LINES)) {
    for (let i = 0; i < stations.length - 1; i++) {
      const a = filteredStops.find((s) => s.mode === 'metro' && s.name === stations[i]);
      const b = filteredStops.find((s) => s.mode === 'metro' && s.name === stations[i + 1]);
      if (a && b) {
        const d = haversineKm(a.lat, a.lon, b.lat, b.lon);
        addEdge(a.id, b.id, d, 'metro');
        addEdge(b.id, a.id, d, 'metro');
      }
    }
  }

  const busStops = filteredStops.filter((s) => s.mode === 'bus');
  for (let i = 0; i < busStops.length; i++) {
    for (let j = i + 1; j < busStops.length; j++) {
      const d = haversineKm(busStops[i].lat, busStops[i].lon, busStops[j].lat, busStops[j].lon);
      if (d <= 4.0) {
        addEdge(busStops[i].id, busStops[j].id, d, 'bus');
        addEdge(busStops[j].id, busStops[i].id, d, 'bus');
      }
    }
  }

  for (let i = 0; i < filteredStops.length; i++) {
    for (let j = i + 1; j < filteredStops.length; j++) {
      const d = haversineKm(filteredStops[i].lat, filteredStops[i].lon, filteredStops[j].lat, filteredStops[j].lon);
      if (d <= 0.6) {
        addEdge(filteredStops[i].id, filteredStops[j].id, d, 'walk');
        addEdge(filteredStops[j].id, filteredStops[i].id, d, 'walk');
      }
    }
  }

  return { filteredStops, adj };
}

function runDijkstra(adj, startId, endId, walkPref, crowdPref, startMins) {
  const dist = new Map();
  const prev = new Map();
  const visited = new Set();

  for (const nodeId of adj.keys()) dist.set(nodeId, Infinity);
  dist.set(startId, 0);

  while (visited.size < adj.size) {
    let current = null;
    let bestCost = Infinity;
    for (const [nodeId, d] of dist.entries()) {
      if (!visited.has(nodeId) && d < bestCost) {
        bestCost = d;
        current = nodeId;
      }
    }
    if (current === null || current === endId) break;
    visited.add(current);

    for (const edge of adj.get(current) || []) {
      if (visited.has(edge.to)) continue;
      const mult = getPreferenceMultiplier(walkPref, crowdPref, startMins, edge.edgeType);
      const candidate = dist.get(current) + edge.distKm * mult;
      if (candidate < dist.get(edge.to)) {
        dist.set(edge.to, candidate);
        prev.set(edge.to, { from: current, distKm: edge.distKm, edgeType: edge.edgeType });
      }
    }
  }

  if (dist.get(endId) === Infinity) return null;

  const rawPath = [];
  let curr = endId;
  while (curr !== undefined) {
    const info = prev.get(curr);
    rawPath.unshift({ id: curr, segmentKm: info ? info.distKm : 0, edgeType: info ? info.edgeType : 'start' });
    curr = info ? info.from : undefined;
  }

  return { rawPath, weightedCost: dist.get(endId) };
}

function computeNextVehicleArrival(currentMin, stopId, index, isMetro) {
  const serviceStart = 360;
  const serviceEnd = 1440;
  const dayMin = ((currentMin % 1440) + 1440) % 1440;

  if (dayMin < serviceStart) {
    const waitMin = serviceStart - dayMin;
    return { inService: false, waitMinutes: waitMin, nextVehicleTime: formatMinutes(currentMin + waitMin) };
  }
  if (dayMin >= serviceEnd) {
    const waitMin = 1440 - dayMin + serviceStart;
    return { inService: false, waitMinutes: waitMin, nextVehicleTime: formatMinutes(currentMin + waitMin) };
  }

  const peak = isPeakHour(dayMin);
  const headway = isMetro ? (peak ? 3 : 6) : peak ? 7 : 12;
  const stopPhase = (Number(stopId) || index) % headway;
  const waitMin = (headway - ((dayMin + stopPhase) % headway)) % headway;

  return { inService: true, waitMinutes: waitMin, nextVehicleTime: formatMinutes(currentMin + waitMin) };
}

function buildRealisticSchedule(pathNodes, startMins) {
  let currentMin = startMins;
  const schedule = [];

  for (let i = 0; i < pathNodes.length; i++) {
    const stop = pathNodes[i];
    const isMetro = (stop.mode || '').toLowerCase() === 'metro';
    const peak = isPeakHour(currentMin);
    const arriveMin = currentMin;
    const nextArrival = computeNextVehicleArrival(arriveMin, stop.id, i, isMetro);
    const dwellMin = i === 0 ? 0 : 0.5;
    const departMin = arriveMin + nextArrival.waitMinutes + dwellMin;

    schedule.push({
      stopName: stop.name,
      mode: isMetro ? 'Metro' : 'Bus',
      arrives: formatMinutes(arriveMin),
      nextVehicleTime: nextArrival.nextVehicleTime,
      waitMinutes: Math.round(nextArrival.waitMinutes),
      inService: nextArrival.inService,
      departs: formatMinutes(departMin)
    });

    if (i < pathNodes.length - 1) {
      const distKm = pathNodes[i + 1].segmentKm || 0.8;
      const speedKmh = isMetro ? 38 : peak ? 16 : 22;
      currentMin = departMin + (distKm / speedKmh) * 60;
    }
  }

  const firstStop = schedule[0] || null;
  return {
    currentTime: formatMinutes(startMins),
    operatingHours: '06:00 AM - 12:00 AM',
    nextVehicleAtStart: firstStop
      ? {
          stopName: firstStop.stopName,
          mode: firstStop.mode,
          nextArrivalTime: firstStop.nextVehicleTime,
          waitMinutes: firstStop.waitMinutes,
          inService: firstStop.inService
        }
      : null,
    departureTime: firstStop ? firstStop.departs : formatMinutes(currentMin),
    arrivalTime: schedule[schedule.length - 1]?.arrives || formatMinutes(currentMin),
    stops: schedule
  };
}

async function getAllStops() {
  const metroRows = (await dbAll("SELECT * FROM stops WHERE LOWER(mode) = 'metro' ORDER BY name ASC")).map((r) => ({ ...r, mode: 'metro' }));
  const busRows = await getBusStops();
  return [...metroRows, ...busRows].sort((a, b) => a.name.localeCompare(b.name));
}

app.get('/api/stops', async (req, res) => {
  try {
    const mode = (req.query.mode || 'all').toLowerCase();
    const allStops = await getAllStops();
    res.json(mode === 'all' ? allStops : allStops.filter((s) => s.mode === mode));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/route', async (req, res) => {
  try {
    const rawStart = req.query.startId ?? req.query.start;
    const rawEnd = req.query.endId ?? req.query.end;
    const mode = (req.query.mode || 'all').toLowerCase();
    const walkPref = (req.query.walk || 'off').toLowerCase();
    const crowdPref = (req.query.crowd || 'off').toLowerCase();

    if (!rawStart || !rawEnd) {
      return res.status(400).json({ error: 'Start and end stops are required.' });
    }

    const allStops = await getAllStops();
    const startStop = allStops.find((s) => String(s.id) === String(rawStart)) || allStops.find((s) => s.name.toLowerCase() === String(rawStart).toLowerCase());
    const endStop = allStops.find((s) => String(s.id) === String(rawEnd)) || allStops.find((s) => s.name.toLowerCase() === String(rawEnd).toLowerCase());

    if (!startStop || !endStop) {
      return res.status(404).json({ error: 'Selected stop was not found.' });
    }

    const startMins = getCurrentMinutes();
    const { adj } = buildGraph(allStops, mode);
    const result = runDijkstra(adj, startStop.id, endStop.id, walkPref, crowdPref, startMins);

    if (!result) {
      return res.status(404).json({ error: 'No route found for selected mode/stops' });
    }

    const stopMap = new Map(allStops.map((s) => [s.id, s]));
    const orderedNodes = result.rawPath.map((item) => {
      const s = stopMap.get(item.id);
      return { ...s, segmentKm: Number(item.segmentKm.toFixed(3)), edgeType: item.edgeType };
    });

    const totalDistanceKm = Number(orderedNodes.reduce((acc, n) => acc + n.segmentKm, 0).toFixed(2));

    res.json({
      stops: orderedNodes,
      totalDistanceKm,
      weightedCost: Number(result.weightedCost.toFixed(2)),
      schedule: buildRealisticSchedule(orderedNodes, startMins)
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

seedDatabase()
  .then(() => {
    app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
  })
  .catch((err) => console.error('Failed to initialize database:', err));
