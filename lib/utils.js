import { jidDecode, jidNormalizedUser } from '@whiskeysockets/baileys';
import { config } from '../config.js';

export const ownerJIDSet = new Set(
    (config.ownerNumbers || []).map(jid => jidNormalizedUser(jid))
);

async function getRealNumber(jid, sock) {
    const results = await sock.onWhatsApp(jid);
    if (!results || results.length === 0) return jid; // fallback -> biar ga null
    return results[0].jid;
}

async function getNormalizedSender(m, sock) {
    const raw = m.key.fromMe
        ? sock.user.id
        : (m.key.participant || m.key.remoteJid);

    return await getRealNumber(raw, sock);
}

async function initializeOwnerSet(sock) {
    for (const raw of config.ownerNumbers) {
        const results = await sock.onWhatsApp(raw);
        if (!results || results.length === 0) continue;

        const sFormat = results[0].jid; // selalu dalam @s.whatsapp.net
        ownerJIDSet.add(jidNormalizedUser(sFormat));
    }
}

function watchOwnerPresence(m) {
    if (!m.sender) return;

    const sender = jidNormalizedUser(m.sender.raw); // normalize semua format
    const senderDec = jidDecode(sender);
    if (!senderDec?.user) return;

    // cek apakah user ini ada di daftar owner (dibanding userID-nya)
    for (const owner of ownerJIDSet) {
        const ownerDec = jidDecode(owner);
        if (!ownerDec?.user) continue;

        if (ownerDec.user === senderDec.user) {
            // ✅ Match user → tambahkan bentuk LID / device / lainnya
            ownerJIDSet.add(sender);
            return;
        }
    }
}

export {
    getRealNumber,
    getNormalizedSender,
    initializeOwnerSet,
    watchOwnerPresence
}