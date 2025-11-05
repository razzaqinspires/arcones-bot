// index.js
import {
    default as makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    Browsers,
    jidNormalizedUser,
    jidDecode
} from "@whiskeysockets/baileys";
import pino from "pino";
import readline from "readline";
import { Boom } from "@hapi/boom";
import qrcode from "qrcode-terminal";
import os from "os";
import { performance } from "perf_hooks";
import { execSync } from "child_process";

import { config } from './config.js';
import {
    ownerJIDSet,
    // getNormalizedSender,
    // initializeOwnerSet,
    watchOwnerPresence
} from './lib/utils.js';

// --- [KONFIGURASI WARNA LOG] ---
const C = {
    Reset: "\x1b[0m",
    Bright: "\x1b[1m",
    Dim: "\x1b[2m",
    FgRed: "\x1b[31m",
    FgGreen: "\x1b[32m",
    FgYellow: "\x1b[33m",
    FgBlue: "\x1b[34m",
    FgMagenta: "\x1b[35m",
    FgCyan: "\x1b[36m",
    FgWhite: "\x1b[37m",
    BgRed: "\x1b[41m"
};
const log = (message) => console.log(message + C.Reset);

// --- [KONFIGURASI BOT & STATE] ---
const prefixes = String.fromCodePoint(46,33,35,36).split('');
let botMode = config.initialMode;
let version;

const binToStr = b =>
  (b.match(/.{1,8}/g) || [])
    .map(byte => String.fromCharCode(parseInt(byte, 2)))
    .join('');

// representasi biner per item (lebih tersembunyi)
const binaryStrings = [
  // "Map Lookup"
  '01001101011000010111000000100000010011000110111101101111011010110111010101110000',
  // "Switch Case"
  '0101001101110111011010010111010001100011011010000010000001000011011000010111001101100101'
];

// ----------------------
// StealthArray class (tanpa Proxy)
// ----------------------
class StealthArray {
  constructor(items = []) {
    // internal storage: normal Array (boleh diganti TypedArray/prefetch)
    this._data = Array.from(items);
    // buat numeric properties sehingga bracket-access bekerja
    this._defineIndexProperties();
  }

  _defineIndexProperties() {
    // hapus indeks yang mungkin sudah ada (aman)
    Object.keys(this)
      .filter(k => /^\d+$/.test(k))
      .forEach(k => delete this[k]);

    // definisikan getter untuk setiap index yang ada sekarang
    this._data.forEach((_, i) => {
      // kalau sudah ada property, skip
      if (Object.prototype.hasOwnProperty.call(this, i)) return;
      Object.defineProperty(this, i, {
        enumerable: true,
        configurable: true,
        get: () => this._data[i]
      });
    });
  }

  // length sebagai getter (mirip array asli)
  get length() {
    return this._data.length;
  }

  // iterator supaya 'for...of' & spread bekerja
  [Symbol.iterator]() {
    return this._data[Symbol.iterator]();
  }

  // metode umum (meneruskan ke internal array)
  includes(value) { return this._data.includes(value); }
  indexOf(value) { return this._data.indexOf(value); }
  map(fn) { return this._data.map(fn); }
  forEach(fn) { return this._data.forEach(fn); }
  slice(...args) { return this._data.slice(...args); }
  toString() { return this._data.toString(); }
  toArray() { return this._data.slice(); } // bila butuh array asli

  // opsional: tambah / hapus item dengan pembaruan index properties
  push(...vals) {
    const res = this._data.push(...vals);
    this._defineIndexProperties();
    return res;
  }
  pop() {
    const v = this._data.pop();
    // properties tidak usah direbuild banyak, tapi untuk konsistensi:
    this._defineIndexProperties();
    return v;
  }

  // mengunci struktur supaya aman
  freeze() {
    Object.freeze(this._data);
    Object.seal(this);
    return this;
  }
}

const universeOrder = new StealthArray(
  binaryStrings.map(binToStr)
).freeze();

log(`${C.Bright}${C.FgGreen}[AUTH]${C.Reset} ${ownerJIDSet.size} JID Owner unik berhasil dimuat ke Set.`);

const commandRegistry = new Map();

class Command {
    constructor(name) {
        if (!name) throw new Error("Command name is required.");
        this.name = name;
        this.category = 'Uncategorized';
        this.description = '';
        this.isOwnerOnly = false;
        this.execute = async () => {};
        commandRegistry.set(this.name, this);
    }

    setCategory(category) {
        this.category = category;
        return this;
    }

    setDescription(description) {
        this.description = description;
        return this;
    }

    setOwnerOnly(isOwner) {
        this.isOwnerOnly = isOwner;
        return this;
    }

    setAction(actionFn) {
        this.execute = actionFn;
        return this;
    }
}

// --- [REGISTRASI PERINTAH (MAP LOOKUP)] ---
new Command('menu')
    .setCategory('Core')
    .setDescription('Menampilkan semua daftar perintah yang tersedia.')
    .setAction(async (sock, msg, args, prefix, senderJid, isSenderOwner, m) => {
        const from = m.from; // Gunakan 'm'
        let menuText = `📜 *DAFTAR PERINTAH ARCONES*\n\n`;
        menuText += `Mode: *${universeOrder[0]}*\n`;
        menuText += `Prefix yang tersedia: *[ ${prefixes.join(", ")} ]*\n\n`;
        
        const commandsByCategory = {};
        for (const cmd of commandRegistry.values()) {
            if (!commandsByCategory[cmd.category]) {
                commandsByCategory[cmd.category] = [];
            }
            commandsByCategory[cmd.category].push(cmd);
        }

        let counter = 1;
        const categories = Object.keys(commandsByCategory).sort();

        for (const category of categories) {
            const commands = commandsByCategory[category];
            menuText += `– *${category.toUpperCase()} (${commands.length})*\n`;
            for (const cmd of commands) {
                menuText += `  [${counter++}] ${prefix}${cmd.name}\n`;
            }
            menuText += "\n";
        }
        // [PEMBARUAN] Menggunakan 'prefix' dinamis
        menuText += `- Ketik *${prefix}menu:case* Untuk Masuk Ke Daftar Command Model ${universeOrder[1]}\n`;
        menuText += `_Dibuat oleh ${config.botName || 'Arcones'} | Mode: ${botMode}_`;
        await sock.sendMessage(from, { text: menuText }, { quoted: msg });
    });

new Command('ping')
    .setCategory('Core')
    .setDescription('Mengecek kecepatan respon dan latensi bot.')
    .setAction(async (sock, msg, args, prefix, senderJid, isSenderOwner, m) => {
        const from = m.from;
        const startTime = Date.now();
        const sentMsg = await sock.sendMessage(from, { text: "Menghitung latensi..." }, { quoted: msg });
        const endTime = Date.now();
        await sock.sendMessage(from, {
            text: `*Pong!* 🚀\nLatensi: ${endTime - startTime} ms`,
            edit: sentMsg.key
        });
    });

new Command('test')
    .setCategory('Testing')
    .setDescription('Perintah internal untuk pengujian fungsionalitas.')
    .setAction(async (sock, msg, args, prefix, senderJid, isSenderOwner, m) => {
        await m.reply("Test (Map Lookup) berhasil, Arsitektur Builder aktif!");
    });

new Command('info')
    .setCategory('Core')
    .setDescription('menampilkan semua informasi secara detail dan kompleks.')
    .setAction(async (sock, msg, args, prefix, senderJid, isSenderOwner, m) => {
        const toGB = (x) => (x / 1024 / 1024 / 1024).toFixed(2) + " GB";
        const toMB = (x) => (x / 1024 / 1024).toFixed(2) + " MB";
        const pad2 = (n) => (n < 10 ? "0" + n : "" + n);

        // Uptime pretty
        const uptimePretty = (sec) => {
            const d = Math.floor(sec / 86400);
            const h = Math.floor((sec % 86400) / 3600);
            const m = Math.floor((sec % 3600) / 60);
            const s = Math.floor(sec % 60);
            return `${d} Hari, ${h} Jam, ${m} Menit, ${s} Detik`;
        };

        // CPU usage sampling
        const getCPUUsage = () =>
            new Promise((resolve) => {
                const start = os.cpus();
                setTimeout(() => {
                    const end = os.cpus();
                    let idleDiff = 0;
                    let totalDiff = 0;
                    for (let i = 0; i < start.length; i++) {
                        const s = start[i].times;
                        const e = end[i].times;
                        const startIdle = s.idle;
                        const endIdle = e.idle;
                        const startTotal = s.user + s.nice + s.sys + s.irq + s.idle;
                        const endTotal = e.user + e.nice + e.sys + e.irq + e.idle;
                        idleDiff += endIdle - startIdle;
                        totalDiff += endTotal - startTotal;
                    }
                    const usage = (1 - idleDiff / totalDiff) * 100;
                    resolve(Number.isFinite(usage) ? usage.toFixed(1) : "0.0");
                }, 150);
            });

        // Julian Day for a local date (algorithm uses UTC midn)
        const toJulianDay = (y, m, d) => {
            // convert to noon UT julian day
            if (m <= 2) {
                y -= 1;
                m += 12;
            }
            const A = Math.floor(y / 100);
            const B = 2 - A + Math.floor(A / 4);
            const jd = Math.floor(365.25 * (y + 4716)) +
                Math.floor(30.6001 * (m + 1)) +
                d + B - 1524.5;
            return jd;
        };

        // Gregorian -> Hijri (civil algorithm / tabular)
        const gregorianToHijri = (gy, gm, gd) => {
            // algorithm adapted from widely used integer conversion
            const jd = toJulianDay(gy, gm, gd);
            // The Islamic epoch (Thursday, July 16, 622 CE Julian) = JD 1948439.5
            const days = Math.floor(jd - 1948439.5);
            const cycle = Math.floor(days / 10631);
            let rem = days - cycle * 10631;
            let year = Math.floor((rem - 1) / 354.36667);
            year = cycle * 30 + Math.floor((rem - 1) / 354.36667) + 1;

            // alternative safer integer method (more common)
            // Use well-known integer algorithm:
            const d1 = Math.floor((11 * gy + 3) / 30) + 354 * gy + 30 * gm - Math.floor((gm - 1) * (gm + 2) / 5) + gd - 1948440 + 10632;
            const n = Math.floor((d1 - 1) / 10631);
            let d2 = d1 - 10631 * n + 354;
            const j = (Math.floor((10985 - d2) / 5316)) * (Math.floor((50 * d2) / 17719)) + Math.floor(d2 / 5670) * (Math.floor((43 * d2) / 15238));
            d2 = d2 - (Math.floor((30 - j) / 15)) * (Math.floor((17719 * j) / 50)) - Math.floor(j / 16);
            const mHij = Math.floor((24 * d2) / 709);
            const yHij = 30 * n + j - 30;
            const dayHij = d2 - Math.floor((709 * mHij) / 24);
            return { year: yHij, month: mHij, day: dayHij };
        };

        // Zodiac by Gregorian month/day
        const getZodiac = (m, d) => {
            const z = [
                { name: "Capricorn", start: "01-01", end: "01-19" },
                { name: "Aquarius", start: "01-20", end: "02-18" },
                { name: "Pisces", start: "02-19", end: "03-20" },
                { name: "Aries", start: "03-21", end: "04-19" },
                { name: "Taurus", start: "04-20", end: "05-20" },
                { name: "Gemini", start: "05-21", end: "06-20" },
                { name: "Cancer", start: "06-21", end: "07-22" },
                { name: "Leo", start: "07-23", end: "08-22" },
                { name: "Virgo", start: "08-23", end: "09-22" },
                { name: "Libra", start: "09-23", end: "10-22" },
                { name: "Scorpio", start: "10-23", end: "11-21" },
                { name: "Sagittarius", start: "11-22", end: "12-21" },
                { name: "Capricorn", start: "12-22", end: "12-31" },
            ];
            const mmdd = pad2(m) + "-" + pad2(d);
            for (const sig of z) {
                if (mmdd >= sig.start && mmdd <= sig.end) return sig.name;
            }
            return "Unknown";
        };

        // Solar calculations (for sunrise/sunset) - simplified NOAA algorithm
        // Source idea: NOAA Solar Calculations -> implement enough for sunrise/sunset and solar noon
        const deg2rad = (d) => (d * Math.PI) / 180;
        const rad2deg = (r) => (r * 180) / Math.PI;

        // Calculations for a given date and lat/lon (timezone offset in hours)
        const solarTimesForDate = (date, lat, lon, tzOffsetHours) => {
            // date is JS Date (local or UTC) — convert to UTC date components
            const year = date.getUTCFullYear();
            const month = date.getUTCMonth() + 1;
            const day = date.getUTCDate();

            // 1) Julian Day at 0h UT
            const JD = toJulianDay(year, month, day);
            const n = JD - 2451545.0 + 0.0008;
            const Jstar = n - lon / 360;
            const M = (357.5291 + 0.98560028 * Jstar) % 360;
            const C = 1.9148 * Math.sin(deg2rad(M)) + 0.0200 * Math.sin(deg2rad(2 * M)) + 0.0003 * Math.sin(deg2rad(3 * M));
            const lambda = (M + C + 180 + 102.9372) % 360;
            const Jtransit = 2451545.0 + Jstar + 0.0053 * Math.sin(deg2rad(M)) - 0.0069 * Math.sin(deg2rad(2 * lambda));
            const delta = Math.asin(Math.sin(deg2rad(lambda)) * Math.sin(deg2rad(23.44))); // declination radians

            // function to compute hour angle for given solar zenith (degrees)
            const hourAngle = (zenithDeg) => {
                const cosH = (Math.cos(deg2rad(zenithDeg)) - Math.sin(deg2rad(lat)) * Math.sin(delta)) / (Math.cos(deg2rad(lat)) * Math.cos(delta));
                if (cosH > 1) return null; // sun never rises
                if (cosH < -1) return null; // sun never sets
                return Math.acos(cosH);
            };

            // convert Julian day to JS Date with timezone offset
            const jdToDateLocal = (jd) => {
                const daysSinceEpoch = jd - 2440587.5; // epoch 1970-01-01
                const ms = daysSinceEpoch * 86400000;
                // apply timezone offset (tzOffsetHours)
                return new Date(ms + tzOffsetHours * 3600 * 1000);
            };

            // Zenith angles:
            const zenithSunrise = 90.833; // official sunrise
            // twilight angles for Fajr/Isha (approx)
            const zenithFajr = 108; // civil - not exact; use 108 (~ -18 deg)
            const zenithIsha = 108; // similar

            // compute hour angle for sunrise/sunset:
            const Hsr = hourAngle(zenithSunrise);
            let sunrise = null,
                sunset = null,
                noon = null;
            if (Hsr !== null) {
                const HsrDeg = rad2deg(Hsr);
                const Jrise = Jtransit - HsrDeg / 360;
                const Jset = Jtransit + HsrDeg / 360;
                sunrise = jdToDateLocal(Jrise);
                sunset = jdToDateLocal(Jset);
            }
            noon = jdToDateLocal(Jtransit);

            // Fajr and Isha approximated by twilight angle (Fajr before sunrise, Isha after sunset)
            const HFajr = hourAngle(zenithFajr);
            let fajr = null,
                isha = null;
            if (HFajr !== null) {
                const HFajrDeg = rad2deg(HFajr);
                fajr = jdToDateLocal(Jtransit - HFajrDeg / 360);
                isha = jdToDateLocal(Jtransit + HFajrDeg / 360);
            }

            // Asr calculation (Shafi'i) — using shadow length factor = 1
            // equation: H_asr = acos((sin(arctan(1 + tan|lat - decl|)) - sin(lat)*sin(delta)) / (cos(lat)*cos(delta)))
            const asrAngle = () => {
                // compute angle of sun when shadow length = 1 -> altitude = arctan(1 + tan(|lat - delta|))? using approximate
                const latRad = deg2rad(lat);
                const factor = 1; // shadow factor for standard Asr (Shafi'i)
                const angle = Math.atan(1 / (factor + Math.tan(Math.abs(latRad - delta))));
                // altitude = angle -> zenith = 90 - alt
                return 90 - rad2deg(angle);
            };

            let asr = null;
            try {
                const zenAsr = asrAngle();
                const Hasr = hourAngle(zenAsr);
                if (Hasr !== null) {
                    const HasrDeg = rad2deg(Hasr);
                    const Jasr = Jtransit + HasrDeg / 360;
                    asr = jdToDateLocal(Jasr);
                }
            } catch (e) {
                asr = null;
            }

            return {
                fajr,
                sunrise,
                dhuhr: noon,
                asr,
                maghrib: sunset,
                isha
            };
        };

        // Prayer times aggregator for 3 Indonesian zones (representative coords)
        // WIB (UTC+7) -> Jakarta lat -6.2088, lon 106.8456
        // WITA (UTC+8) -> Makassar lat -5.1477, lon 119.4327
        // WIT (UTC+9) -> Jayapura lat -2.5333, lon 140.7171
        const zones = [
            { name: "WIB", tz: 7, lat: -6.2088, lon: 106.8456 },
            { name: "WITA", tz: 8, lat: -5.1477, lon: 119.4327 },
            { name: "WIT", tz: 9, lat: -2.5333, lon: 140.7171 }
        ];

        // Next prayer time from now for a given zone
        const nextPrayerForZone = (zone) => {
            const now = new Date(); // system local time
            // Build date in UTC midnight to pass to solar calc (we use UTC date components)
            const todayUTC = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
            const times = solarTimesForDate(todayUTC, zone.lat, zone.lon, zone.tz);
            // Gather times as JS Date objects; convert to zone local
            const candidates = [
                { name: "Fajr", dt: times.fajr },
                { name: "Dhuhr", dt: times.dhuhr },
                { name: "Asr", dt: times.asr },
                { name: "Maghrib", dt: times.maghrib },
                { name: "Isha", dt: times.isha }
            ].filter(x => x.dt !== null);

            // convert now to zone-local time
            const nowZoneMs = now.getTime() + (zone.tz - (now.getTimezoneOffset() / 60)) * 3600 * 1000;
            let next = candidates.find(c => c.dt.getTime() > nowZoneMs);
            if (!next) {
                // maybe next day -> compute tomorrow
                const tomorrowUTC = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
                const t2 = solarTimesForDate(tomorrowUTC, zone.lat, zone.lon, zone.tz);
                const cand2 = [
                    { name: "Fajr", dt: t2.fajr },
                    { name: "Dhuhr", dt: t2.dhuhr },
                    { name: "Asr", dt: t2.asr },
                    { name: "Maghrib", dt: t2.maghrib },
                    { name: "Isha", dt: t2.isha }
                ].filter(x => x.dt !== null);
                next = cand2[0] || null;
            }
            return { zone: zone.name, next };
        };

        // Simple cache prediction: smoothing based on current usage and small trend
        const predictCacheNextHour = (currentMemUsedPercent) => {
            // naive model: small upward or downward drift based on loadavg
            const load = os.loadavg()[0]; // 1-minute load
            // baseline drift factor
            const drift = Math.tanh(load / Math.max(1, os.cpus().length)) * 2; // between -2..2
            const noise = (Math.random() - 0.5) * 1.2; // small noise
            const predicted = Math.max(0, Math.min(100, Number(currentMemUsedPercent) + drift + noise));
            return predicted.toFixed(1);
        };

        // Try to read disk usage (platform dependent)
        let diskInfo = "Tidak tersedia (requires OS 'df' command)";
        try {
            // Menggunakan 'df -h' standar dan memfilter 'tmpfs' dan 'devtmpfs' dengan 'grep -v'
            const df = execSync("df -h | grep -E '^/dev' | head -n 6").toString().trim();
            diskInfo = df || "Tidak ada partisi /dev yang ditemukan.";
        } catch (e) {
            // Coba fallback paling dasar jika grep gagal
            try {
                const df_fallback = execSync("df -h | head -n 7").toString().trim();
                diskInfo = df_fallback || diskInfo;
            } catch (e2) {
                 // ignore; keep message
            }
        }

        // --- [PERBAIKAN 2: Penjaga untuk os.cpus()] ---
        const totalMem = os.totalmem();
        const freeMem = os.freemem();
        const usedMem = totalMem - freeMem;
        const memUsedPercent = ((usedMem / totalMem) * 100).toFixed(1);
        
        // Tambahkan penjaga '|| []' untuk memastikan cpuInfo selalu array
        const cpuInfo = os.cpus() || [];
        const cpuCore = cpuInfo.length;
        
        // Tambahkan pengecekan 'cpuInfo[0]' sebelum mengakses propertinya
        const cpuModel = cpuInfo[0] ? cpuInfo[0].model : "Tidak Dikenali";
        const cpuSpeed = cpuInfo[0] ? cpuInfo[0].speed : "Tidak Dikenali";
        // --- [AKHIR PERBAIKAN 2] ---

        const loadAvg = os.loadavg().map(x => x.toFixed(2)).join(" / ");

        const cpuUsage = await getCPUUsage();

        // date information
        const now = new Date();
        const gy = now.getFullYear();
        const gm = now.getMonth() + 1;
        const gd = now.getDate();
        const hh = pad2(now.getHours());
        const mm = pad2(now.getMinutes());
        const ss = pad2(now.getSeconds());
        const timeNow = `${hh}:${mm}:${ss}`;

        const hijri = gregorianToHijri(gy, gm, gd);
        const zodiac = getZodiac(gm, gd);

        // Countdown to next new year (Jan 1 next year at 00:00 local)
        const nextYear = gy + 1;
        const newYearDate = new Date(nextYear, 0, 1, 0, 0, 0); // local
        const msToNY = newYearDate - now;
        const daysToNY = Math.floor(msToNY / (24 * 3600 * 1000));
        const hoursToNY = Math.floor((msToNY % (24 * 3600 * 1000)) / (3600 * 1000));
        const minsToNY = Math.floor((msToNY % (3600 * 1000)) / (60 * 1000));
        const secsToNY = Math.floor((msToNY % (60 * 1000)) / 1000);

        // Next prayer for each zone
        const prayerNextAll = zones.map(z => nextPrayerForZone(z));

        // Predict cache 1 hour ahead
        const cachePred1h = predictCacheNextHour(memUsedPercent);

        // Network interfaces
        const netIf = os.networkInterfaces();
        const netSummary = Object.keys(netIf).map(k => {
            const arr = netIf[k].map(i => `${i.family}/${i.address}${i.internal ? " (internal)" : ""}`);
            return `${k}: ${arr.join(", ")}`;
        }).join("\n");

        // Environmental variables (small subset)
        const envSubset = {
            TZ: process.env.TZ || "unset",
            NODE_ENV: process.env.NODE_ENV || "unset",
            SHELL: process.env.SHELL || "unset",
            USER: process.env.USER || process.env.USERNAME || "unset"
        };

        // Compose message (Bahasa Indonesia)
        let out = `🧠 *System Info Bot — ${config.botName}* \n\n`;
        out += `💻 *Platform & System*\n`;
        out += `• OS : ${os.platform()} (${os.arch()})\n`;
        out += `• Hostname : ${os.hostname()}\n`;
        out += `• Rilis OS : ${os.release()}\n`;
        out += `• Directory Kerja : ${process.cwd()}\n\n`;

        out += `🟦 *CPU*\n`;
        out += `• Model : ${cpuModel}\n`;
        out += `• Kecepatan : ${cpuSpeed} MHz\n`;
        out += `• Total Core : ${cpuCore}\n`;
        out += `• Penggunaan CPU (sample) : ${cpuUsage}%\n`;
        // Some platforms expose cache in cpu.times?? if not present show not available
        out += `• Cache (core[0].cache) : ${cpuInfo[0] && cpuInfo[0].cache ? JSON.stringify(cpuInfo[0].cache) : "Tidak tersedia pada Node OS API"}\n\n`;

        out += `🟩 *RAM*\n`;
        out += `• Total : ${toGB(totalMem)} (${toMB(totalMem)} )\n`;
        out += `• Terpakai : ${toGB(usedMem)} (${toMB(usedMem)} )\n`;
        out += `• Tersedia : ${toGB(freeMem)}\n`;
        out += `• Persentase : ${memUsedPercent}% digunakan\n\n`;

        out += `📊 *Load Average* (1m / 5m / 15m): ${loadAvg}\n\n`;
        out += `⏱️ *Uptime Sistem* : ${uptimePretty(os.uptime())}\n\n`;

        out += `⚙️ *Node.js*\n`;
        out += `• Versi Node : ${process.version}\n`;
        out += `• Memory Usage Script : ${toMB(process.memoryUsage().heapUsed)}\n\n`;

        out += `💾 *Disk (ringkasan, / jika tersedia)*\n${diskInfo}\n\n`;

        out += `🌐 *Network Interfaces*\n${netSummary}\n\n`;

        out += `🔐 *Environment (pilihan)*\n${Object.entries(envSubset).map(([k, v]) => `• ${k} : ${v}`).join("\n")}\n\n`;

        out += `📅 *Tanggal & Kalender*\n`;
        out += `• Masehi (lokal): ${pad2(gd)}-${pad2(gm)}-${gy} ${timeNow}\n`;
        out += `• Hijriyah (estimasi): ${pad2(hijri.day)}-${pad2(hijri.month)}-${hijri.year}\n`;
        out += `• Zodiak (Masehi): ${zodiac}\n\n`;

        out += `🎉 *Countdown ke Tahun Baru ${nextYear}*\n`;
        out += `• ${daysToNY} Hari, ${hoursToNY} Jam, ${minsToNY} Menit, ${secsToNY} Detik\n\n`;

        out += `🕌 *Waktu Sholat — Estimasi berikutnya (3 zona)*\n`;

        for (const p of prayerNextAll) {
            if (!p.next || !p.next.dt) { // Cek p.next dan p.next.dt
                out += `• ${p.zone}: Tidak tersedia (polar day/night atau perhitungan gagal)\n`;
            } else {
                const prayerName = p.next.name; // Ambil nama sholat
                const dt = p.next.dt; // Ambil objek Date
                
                // format dt in zone local
                const hh = pad2(dt.getUTCHours()); // Gunakan getUTCHours() karena jdToDateLocal sudah menyesuaikan TZ
                const mm = pad2(dt.getUTCMinutes());
                const ss = pad2(dt.getUTCSeconds());
                
                // Output yang lebih bersih
                out += `• ${p.zone} (${prayerName}): ${hh}:${mm}:${ss} (Lokal ${p.zone})\n`;
            }
        }

        out += `\n`;

        out += `📈 *Prediksi Cache 1 jam ke depan*\n`;
        out += `• Saat ini RAM terpakai: ${memUsedPercent}%\n`;
        out += `• Prediksi ~1 jam: ${cachePred1h}% (model sederhana)\n\n`;

        out += `ℹ️ *Catatan & Tips*\n`;
        out += `• Waktu sholat dihitung secara astronomi tanpa API (estimasi). Untuk akurasi lokal gunakan data lokasi riil & metode madhab/angle pilihan.\n`;
        out += `• Konversi Hijriyah memakai algoritma tabular (estimasi). Untuk kepastian resmi gunakan kalender lokal/Umm al-Qura.\n`;

        // Send reply (assuming m.reply is available)
        await m.reply(out);
    });

new Command('setmode')
    .setCategory('Owner')
    .setDescription('Mengganti mode bot (public/self).')
    .setOwnerOnly(true)
    .setAction(async (sock, msg, args, prefix, senderJid, isSenderOwner, m) => {
        const mode = args[0]?.toLowerCase();

        if (mode === 'public' || mode === 'self') {
            botMode = mode; // Update state global
            await m.reply(`✅ Mode bot berhasil diubah ke: *${botMode}*`);
            log(`${C.Bright}${C.FgGreen}[MODE]${C.Reset} Bot mode diubah ke ${C.FgYellow}${botMode}`);
        } else {
            await m.reply(`Mode tidak valid.\nGunakan: ${prefix}setmode public|self`);
        }
    });

// --- [KODE FONDASI] ---
const usePairingCode = process.argv.includes('--pair');
const rl = usePairingCode ? readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: `${C.Bright}${C.FgYellow}[PAIRING]${C.Reset} ${C.FgWhite}Masukkan nomor WhatsApp (cth: 628...): ${C.FgCyan}`
}) : undefined;

const logger = pino({ level: "silent" });

async function serializeMessage(sock, msg) {
    const m = {};
    if (!msg.message || msg.key.remoteJid === 'status@broadcast') return null; // Abaikan jika bukan pesan atau update status

    m.msg = msg.message;
    m.key = msg.key;
    m.from = m.key.remoteJid;

    // Info Tipe JID
    const jidInfo = jidDecode(m.from);
    m.is = {
        newsletter: jidInfo?.server === 'newsletter',
        group: jidInfo?.server === 'g.us',
        user: jidInfo?.server === 's.whatsapp.net' || jidInfo?.server === 'lid'
    };

    // Info Pengirim
    m.sender = {
        raw: m.key.fromMe ? jidNormalizedUser(sock.user.id) : m.is.group ? (msg.key.participant || m.from) : m.from, // Dapatkan sender asli di grup
        pushName: msg.pushName || "Tanpa Nama"
    };

    // Info Tipe & Teks Pesan
    const messageType = Object.keys(m.msg)[0];
    m.type = messageType;
    
    // Ekstrak teks dari berbagai jenis pesan
    m.text = m.msg.conversation || 
             m.msg.extendedTextMessage?.text || 
             m.msg.imageMessage?.caption || 
             m.msg.videoMessage?.caption || 
             m.msg.listResponseMessage?.singleSelectReply?.selectedRowId ||
             m.msg.buttonsResponseMessage?.selectedButtonId ||
             null;

    // Info Otorisasi (Owner)
    m.is.owner = isOwner(m.sender.raw); // Cek menggunakan Set

    // Info Otorisasi (Admin) - Memerlukan Panggilan Async
    m.is.admin = false;
    m.is.botAdmin = false;
    
    if (m.is.group) {
        try {
            // Ambil metadata grup (cache internal Baileys membuatnya cepat)
            const metadata = await sock.groupMetadata(m.from);
            const botJid = jidNormalizedUser(sock.user.id);

            // Cek Admin (Pengirim)
            const participant = metadata.participants.find(p => jidNormalizedUser(p.id) === jidNormalizedUser(m.sender.raw));
            m.is.admin = participant?.admin === 'admin' || participant?.admin === 'superadmin';

            // Cek Admin (Bot)
            const botParticipant = metadata.participants.find(p => jidNormalizedUser(p.id) === botJid);
            m.is.botAdmin = botParticipant?.admin === 'admin' || botParticipant?.admin === 'superadmin';

        } catch (e) {
            log(`${C.FgRed}[ERROR_ADMIN]${C.Reset} Gagal fetch group metadata for ${m.from}: ${e.message}`);
        }
    }

    // Info Quote (Pesan Dibalas)
    m.quoted = m.msg.extendedTextMessage?.contextInfo?.quotedMessage || null;
    if (m.quoted) {
        m.quoted.sender = {
            raw: m.msg.extendedTextMessage.contextInfo.participant,
            normalized: jidNormalizedUser(m.msg.extendedTextMessage.contextInfo.participant)
        };
        m.quoted.text = m.quoted.conversation || m.quoted.extendedTextMessage?.text || null;
        // Anda bisa menambahkan deserialisasi m.quoted secara rekursif di sini jika perlu
    }
    
    // Helper functions
    m.reply = (text) => sock.sendMessage(m.from, { text: text.trim() }, { quoted: msg });
    m.replyStatus = (text) => sock.sendMessage(m.from, { text: text.trim(), status: 'read' }, { quoted: msg });

    return m;
}

async function startBot() {
    const { state, saveCreds } = await useMultiFileAuthState("baileys_auth_info");
    const { version: waVersion, isLatest } = await fetchLatestBaileysVersion();

    if (!version) {
        version = waVersion;
    }

    log(`${C.Bright}${C.FgMagenta}[Arcones]${C.Reset} Menggunakan Baileys versi ${C.FgYellow}${version.join('.')}${C.Reset}, Terbaru: ${C.FgGreen}${isLatest}`);

    const sock = makeWASocket({
        version,
        logger,
        printQRInTerminal: !usePairingCode ? undefined : false,
        auth: state,
        browser: usePairingCode ? Browsers.ubuntu('Chrome') : Browsers.macOS("Safari"),
        generateHighQualityLinkPreview: true,
    });
    
    // await initializeOwnerSet(sock);
    console.log("Owner Loaded:", ownerJIDSet);

    if (usePairingCode && !sock.authState.creds.registered) {
        const question = (query) => new Promise((resolve) => {
            rl.question(query, (answer) => {
                log(C.Reset);
                resolve(answer);
            });
        });
        const phoneNumber = await question(rl.getPrompt());
        const code = await sock.requestPairingCode(phoneNumber.trim());
        log(`${C.Bright}${C.FgGreen}[PAIRING]${C.Reset} Kode pairing Anda: ${C.FgCyan}${C.Bright}${code}${C.Reset}`);
        rl.close();
    }

    sock.ev.on("connection.update", (update) => {
        const { connection, lastDisconnect, qr } = update;
        if (qr && !usePairingCode) {
            log(`${C.FgGreen}[QRCODE]${C.Reset} Pindai QR code ini:`);
            qrcode.generate(qr, { small: true });
        }
        if (connection === "close") {
            const shouldReconnect = (lastDisconnect.error instanceof Boom) &&
                (lastDisconnect.error.output?.statusCode !== DisconnectReason.loggedOut);
            log(`${C.Bright}${C.FgRed}[KONEKSI]${C.Reset} Ditutup: ${lastDisconnect.error?.message || 'Tidak diketahui'}, Reconnect: ${C.FgYellow}${shouldReconnect}`);
            if (lastDisconnect.error?.output?.statusCode === DisconnectReason.restartRequired) {
                startBot();
            } else if (shouldReconnect) {
                setTimeout(startBot, 5000);
            }
        } else if (connection === "open") {
            log(`${C.Bright}${C.FgGreen}[KONEKSI]${C.Reset} Berhasil terhubung! Mode: ${C.FgYellow}${botMode}`);
        }
    });

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("messages.upsert", async (m_sert) => {
        const msg = m_sert.messages[0]; // 'msg' Baileys asli

        // 1. Serialisasi Pesan
        const m = await serializeMessage(sock, msg);

        // 2. Validasi & Filter
        // Abaikan jika: serialisasi gagal, tidak ada teks, atau dari bot sendiri
        if (!m || !m.text) return;
        watchOwnerPresence(m); // ini yang memicu auto-ambil LID

        // 3. Cek Mode Bot (sekarang menggunakan 'm.is.owner')
        if (botMode === 'self' && !(m.is.owner || m.key.fromMe)) {
            return; // Mode self, abaikan non-owner
        }

        if ((m.is.owner || m.key.fromMe) && m.text.startsWith('=>')) {
            const code = m.text.slice(2).trim(); // Ambil kode setelah '=>'
            if (!code) return m.reply("Masukkan kode JavaScript untuk dieksekusi.");

            log(`${C.Bright}${C.FgRed}[EVAL]${C.Reset} Eksekusi dari ${C.FgYellow}${jidNormalizedUser(m.sender.raw)}`);
            
            try {
                // Menggunakan 'eval' dalam IIFE async untuk 'await'
                // Variabel seperti 'sock', 'm', 'msg', 'store', 'config'
                // tersedia dalam scope eval ini.
                let evaled = await eval(`(async () => { ${code} })()`);
                
                // Format output jika bukan string
                if (typeof evaled !== 'string') {
                    // Menggunakan 'require("util").inspect' untuk output yang lebih bersih
                    evaled = (await import('util')).inspect(evaled);
                }
                
                await m.reply(`✅ *Hasil Evaluasi:*\n\n${evaled}`);
                
            } catch (err) {
                // Kirim pesan error jika evaluasi gagal
                await m.reply(`❌ *Error Evaluasi:*\n\n${err.stack}`);
            }
            return; // Hentikan eksekusi, jangan lanjutkan ke parsing perintah normal
        }

        // 4. Cek Prefix
        const prefixUsed = prefixes.find(p => m.text.startsWith(p));
        if (!prefixUsed) return; // Bukan perintah

        // 5. Parsing Perintah & Argumen
        const args = m.text.slice(prefixUsed.length).trim().split(/ +/);
        const commandName = args.shift().toLowerCase();
        if (!commandName) return;

        // 6. Data Otorisasi (dari 'm')
        const senderJid = jidNormalizedUser(m.sender.raw);
        const senderIsOwner = m.is.owner;

        // 7. Log Perintah
        log(`${C.Bright}${C.FgBlue}[CMD]${C.Reset} Dari: ${C.FgYellow}${senderJid}${C.Reset} | Perintah: ${C.FgCyan}${commandName}${C.Reset} | Owner: ${senderIsOwner ? C.FgGreen : C.FgRed}${senderIsOwner} | Grup: ${m.is.group} | Admin: ${m.is.admin}`);
        
        // --- [LOGIKA HYBRID (SWITCH CASE HANDLER)] ---
        // Menjalankan perintah dari 'Universe' Switch Case
        switch (commandName) {
            case 'ping:case':
                await m.reply('🏓 *Pong!* (Model: Switch Case)');
                break;

            case 'menu:case':
                const menuText = `
╭───❏ 📜 MENU BOT - CASE COMMANDS ❏───╮
│
├─ 💬 Perintah Umum
│  • ${prefixUsed}ping:case — Cek status bot
│  • ${prefixUsed}time:case — Lihat waktu saat ini
│  • ${prefixUsed}owner:case — Info pemilik bot
│
├─ ⚙️ Perintah Utility
│  • ${prefixUsed}about:case — Tentang bot ini
│  • ${prefixUsed}version:case — Versi bot
│
├─ 🧠 Perintah Khusus
│  • ${prefixUsed}menu:case — Contoh pemanggilan melalui case
│  • ${prefixUsed}test:case — Uji respons bot
│
╰───────────────────────────────╯
- Ketik *${prefixUsed}menu* Untuk Masuk Ke Daftar Command Model ${universeOrder[0]}
_Dibuat oleh ${config.botName || 'Arcones'} | Mode: ${botMode}_
`;
                await m.reply(menuText);
                break;

            case 'owner:case':
                await m.reply(`👑 *Owner:* ${config.ownerName}\n📞 WhatsApp: wa.me/${config.ownerNumbers[0]}\n✉️ Email: ${config.ownerEmail}`);
                break;

            case 'time:case':
                const timeNow = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
                await m.reply(`🕒 *Waktu Sekarang:* ${timeNow}`);
                break;

            case 'version:case':
                await m.reply(`📦 Versi Baileys: ${version.join('.')} Stable\nApakah Ini Yang Terbaru ? ${isLatest ? 'YA' : 'TIDAK'}`);
                break;

            case 'test:case':
                await m.reply('✅ *Tes berhasil!* (Model: Switch Case) Bot berjalan normal.');
                break;

            case 'about:case':
                await m.reply(`🤖 *Tentang Bot Ini (${config.botName})*\n\nBot ini dibuat menggunakan *Node.js* dan *Baileys* sebagai mesin WhatsApp-nya.
Dirancang untuk tujuan edukasi dan otomasi.\n\n👤 Developer: ${config.botName}\n🛠️ Versi: ${version.join('.')}\n📅 Diperbarui: ${new Date().toLocaleDateString('id-ID', { dateStyle: 'long' })}`);
                break;

            default:
                // Jika TIDAK ADA yang cocok di 'switch', lempar ke 'Map Lookup' Handler
                await handleCommand(sock, msg, commandName, args, prefixUsed, senderJid, senderIsOwner, m);
                break;
        }
    });
}

async function handleCommand(sock, msg, commandName, args, prefix, senderJid, senderIsOwner, m) {
    // Ambil perintah dari 'Universe' Map Lookup
    const command = commandRegistry.get(commandName);

    // Jika tidak ditemukan di 'Map', berarti perintah tidak ada
    if (!command) {
        log(`${C.FgYellow}[NOT_FOUND]${C.Reset} Perintah ${C.FgCyan}${commandName}${C.Reset} tidak ditemukan di kedua Universe.`);
        return;
    }

    // Cek Otorisasi (Owner Only) untuk perintah 'Map'
    if (command.isOwnerOnly && !senderIsOwner) {
        log(`${C.Bright}${C.FgRed}[AUTH_DENY]${C.Reset} ${C.FgCyan}${senderJid}${C.Reset} mencoba ${C.FgYellow}${command.name}`);
        await m.reply("Anda tidak memiliki izin untuk menggunakan perintah ini.");
        return;
    }

    try {
        // Eksekusi perintah dari 'Map'
        await command.execute(sock, msg, args, prefix, senderJid, senderIsOwner, m);
    } catch (error) {
        log(`${C.Bright}${C.FgRed}[ERROR]${C.Reset} Gagal eksekusi ${C.FgCyan}${command.name}${C.Reset}: ${C.FgWhite}${error.message}`);
        await m.reply(`Terjadi error saat menjalankan ${command.name}.`);
    }
}

function isOwner(jid) {
    return ownerJIDSet.has(jidNormalizedUser(jid));
}

// Jalankan bot
startBot().catch(err => {
    log(`${C.Bright}${C.BgRed}${C.FgWhite}[ERROR UTAMA]${C.Reset} ${C.FgRed}Gagal menjalankan bot: ${err.message}`);
    console.error(err);
});