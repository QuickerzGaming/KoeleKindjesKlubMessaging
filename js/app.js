import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut,
         onAuthStateChanged, updateProfile, sendPasswordResetEmail } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, addDoc, onSnapshot, query, orderBy, limit, doc, setDoc, getDoc,
         getDocs, where, serverTimestamp, deleteDoc, updateDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig, CLOUDINARY, APP_SETTINGS } from "./config.js";

const app  = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db   = getFirestore(app);
const MAX_BYTES = APP_SETTINGS.maxFileMB * 1024 * 1024;

// ─── State ────────────────────────────────────────────────────────────────────
let currentUser = null, currentConvo = null, currentConvoType = null;
let msgUnsub = null, readUnsub = null, typingUnsub = null;
let listeners = [];                 // sidebar listeners, cleaned up on sign-out
const unreadUnsubs = new Map();
const unreadCounts = new Map(), lastReadCache = new Map(), msgCacheMap = new Map(), readCache = new Map();
let foundDMUser = null, pendingMembers = [];
let lastDateStr = '', lastSenderId = '';
let typingTimer = null, isTyping = false;
let replyTo = null;
let staged = [];                    // files waiting to be sent
let sending = false;
let nicknames = {};

// ─── Utils ────────────────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);
const isMobile = () => window.matchMedia('(max-width:760px)').matches;
const fmtTime = d => d.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
const toMs = ts => ts?.toMillis ? ts.toMillis() : (ts?.seconds ? ts.seconds * 1000 : 0);
const colName = () => currentConvoType === 'channel' ? 'channels' : 'dms';
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
const AV = ['#7c6aff', '#34d399', '#f87171', '#d9a40f', '#60a5fa', '#f472b6', '#84cc16'];
const avatarColor = n => AV[(n || '?').charCodeAt(0) % AV.length];
const initials = n => (n || '?').trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
function setAvatar(node, name, photoURL) {
  node.replaceChildren();
  if (photoURL) { const img = document.createElement('img'); img.src = photoURL; img.alt = ''; node.append(img); node.style.background = 'transparent'; }
  else { node.textContent = initials(name); node.style.background = avatarColor(name); }
}
function fmtSize(b) { return b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(0) + ' KB' : (b / 1048576).toFixed(1) + ' MB'; }
function fileIcon(type = '', name = '') {
  const ext = name.split('.').pop().toLowerCase();
  if (type.startsWith('image/')) return '🖼️';
  if (type.startsWith('video/')) return '🎞️';
  if (type.startsWith('audio/')) return '🎵';
  if (type === 'application/pdf' || ext === 'pdf') return '📕';
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return '🗜️';
  if (['doc', 'docx', 'txt', 'rtf', 'odt', 'md'].includes(ext)) return '📄';
  if (['xls', 'xlsx', 'csv', 'ods'].includes(ext)) return '📊';
  if (['ppt', 'pptx', 'key'].includes(ext)) return '📽️';
  if (['js', 'html', 'css', 'json', 'py', 'java', 'cs', 'cpp'].includes(ext)) return '🧩';
  return '📎';
}
function linkify(text, parent) {
  const re = /(https?:\/\/[^\s<]+)/g; let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) parent.append(text.slice(last, m.index));
    const a = document.createElement('a'); a.href = m[0]; a.textContent = m[0]; a.target = '_blank'; a.rel = 'noopener noreferrer';
    parent.append(a); last = m.index + m[0].length;
  }
  if (last < text.length) parent.append(text.slice(last));
}
const displayName = (uid, real) => nicknames[uid] || real || 'Onbekend';
function loadNicknames() { try { nicknames = JSON.parse(localStorage.getItem('kkk_nicks_' + currentUser.uid) || '{}'); } catch { nicknames = {}; } }
function saveNicknames() { try { localStorage.setItem('kkk_nicks_' + currentUser.uid, JSON.stringify(nicknames)); } catch {} }

// ─── Toasts & notifications ───────────────────────────────────────────────────
function showToast(title, msg, convoId, kind = '') {
  const t = el('div', 'toast' + (kind ? ' ' + kind : ''));
  const body = el('div', 'toast-body');
  body.append(el('div', 'toast-title', title), el('div', 'toast-msg', msg));
  t.append(el('div', 'toast-icon', kind === 'error' ? '⚠️' : '💬'), body);
  t.onclick = () => { if (convoId) document.querySelector(`.channel-item[data-id="${convoId}"]`)?.click(); dismissToast(t); };
  $('toast-container').append(t);
  setTimeout(() => dismissToast(t), kind === 'error' ? 7000 : 5000);
}
function dismissToast(t) { t.classList.add('hiding'); t.addEventListener('animationend', () => t.remove(), { once: true }); }
const toastError = msg => showToast('Oeps', msg, null, 'error');
function requestNotifPermission() { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); }
function sendBrowserNotif(title, body, convoId) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const n = new Notification(title + ' • KKK', { body, tag: convoId, renotify: true });
  n.onclick = () => { window.focus(); document.querySelector(`.channel-item[data-id="${convoId}"]`)?.click(); n.close(); };
}

// ─── Auth ─────────────────────────────────────────────────────────────────────
function authMsg(msg, type = 'error') { const e = $('auth-msg'); e.textContent = msg; e.className = 'auth-msg ' + type; }
function clearAuthMsg() { $('auth-msg').className = 'auth-msg'; }
function switchTab(tab) {
  $('tab-login').classList.toggle('active', tab === 'login');
  $('tab-signup').classList.toggle('active', tab === 'signup');
  $('login-form').style.display = tab === 'login' ? 'block' : 'none';
  $('signup-form').style.display = tab === 'signup' ? 'block' : 'none';
  clearAuthMsg();
}
const AUTH_ERRORS = {
  'auth/invalid-email': 'Ongeldig e-mailadres.', 'auth/user-not-found': 'Geen account gevonden.',
  'auth/wrong-password': 'Verkeerd wachtwoord.', 'auth/email-already-in-use': 'E-mailadres al in gebruik.',
  'auth/weak-password': 'Wachtwoord minimaal 6 tekens.', 'auth/invalid-credential': 'Verkeerd e-mailadres of wachtwoord.',
  'auth/too-many-requests': 'Te veel pogingen. Probeer het later opnieuw.', 'auth/network-request-failed': 'Geen verbinding.'
};
async function doLogin(e) {
  e.preventDefault(); clearAuthMsg();
  const btn = $('btn-login'); btn.disabled = true;
  try { await signInWithEmailAndPassword(auth, $('login-email').value.trim(), $('login-pass').value); }
  catch (err) { authMsg(AUTH_ERRORS[err.code] || 'Er ging iets mis.'); }
  finally { btn.disabled = false; }
}
async function doSignup(e) {
  e.preventDefault(); clearAuthMsg();
  const name = $('signup-name').value.trim(), email = $('signup-email').value.trim(), pass = $('signup-pass').value;
  if (!name) return authMsg('Voer een weergavenaam in.');
  const btn = $('btn-signup'); btn.disabled = true;
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, pass);
    await updateProfile(cred.user, { displayName: name });
    await setDoc(doc(db, 'users', cred.user.uid), { uid: cred.user.uid, displayName: name, email: (cred.user.email || email).toLowerCase(), createdAt: serverTimestamp() });
    paintMe();
  } catch (err) { authMsg(AUTH_ERRORS[err.code] || 'Er ging iets mis.'); }
  finally { btn.disabled = false; }
}
async function doForgot() {
  const email = $('login-email').value.trim();
  if (!email) return authMsg('Vul eerst je e-mailadres in.');
  try { await sendPasswordResetEmail(auth, email); authMsg('Als dit adres bekend is, is er een resetmail verstuurd.', 'info'); }
  catch (err) { authMsg(AUTH_ERRORS[err.code] || 'Versturen mislukt.'); }
}
function paintMe() {
  if (!currentUser) return;
  $('me-name').textContent = currentUser.displayName || currentUser.email;
  setAvatar($('me-avatar'), currentUser.displayName || currentUser.email, currentUser.photoURL);
}

onAuthStateChanged(auth, user => {
  if (user) {
    currentUser = user;
    $('auth-screen').style.display = 'none';
    $('app').classList.add('visible');
    if (isMobile()) openSidebar();
    paintMe(); loadNicknames(); requestNotifPermission(); loadChannels(); loadDMs();
  } else {
    teardown();
    currentUser = null;
    $('auth-screen').style.display = 'flex';
    $('app').classList.remove('visible');
  }
});

function teardown() {
  [...listeners, msgUnsub, readUnsub, typingUnsub, ...unreadUnsubs.values()].forEach(u => { try { u && u(); } catch {} });
  listeners = []; msgUnsub = readUnsub = typingUnsub = null;
  unreadUnsubs.clear(); unreadCounts.clear(); lastReadCache.clear(); msgCacheMap.clear(); readCache.clear();
  currentConvo = currentConvoType = null; staged = []; replyTo = null; nicknames = {};
  $('channel-list').replaceChildren(); $('dm-list').replaceChildren();
  const main = $('main'); main.replaceChildren();
  main.append(buildEmptyState());
}
function buildEmptyState() {
  const d = el('div', 'no-chat'); d.id = 'no-chat';
  const b = el('button', 'icon-btn', '☰'); b.type = 'button'; b.id = 'btn-menu-empty'; b.onclick = toggleSidebar;
  d.append(b, el('div', 'big-icon', '💬'), el('h3', null, 'Kies een gesprek'), el('p', null, 'Selecteer een kanaal of DM om te beginnen'));
  return d;
}

// ─── Sidebar ──────────────────────────────────────────────────────────────────
function openSidebar() { $('sidebar').classList.add('open'); $('scrim').classList.add('show'); }
function closeSidebar() { $('sidebar').classList.remove('open'); $('scrim').classList.remove('show'); }
function toggleSidebar() {
  if (isMobile()) { $('sidebar').classList.contains('open') ? closeSidebar() : openSidebar(); }
  else $('sidebar').classList.toggle('collapsed');
}

// ─── Profile ──────────────────────────────────────────────────────────────────
function openProfileModal() {
  $('profile-name').value = currentUser.displayName || '';
  setAvatar($('profile-avatar-preview'), currentUser.displayName, currentUser.photoURL);
  const list = $('nickname-list'); list.replaceChildren();
  document.querySelectorAll('#dm-list .channel-item').forEach(item => {
    const uid = item.dataset.otheruid, realName = item.dataset.realname;
    if (!uid || !realName) return;
    const row = el('div', 'nick-row');
    const real = el('span', 'nick-real', realName); real.title = realName;
    const inp = document.createElement('input');
    inp.type = 'text'; inp.className = 'form-input'; inp.placeholder = 'Bijnaam (optioneel)'; inp.dataset.uid = uid; inp.value = nicknames[uid] || ''; inp.maxLength = 30;
    row.append(real, inp); list.append(row);
  });
  if (!list.children.length) list.append(el('div', 'empty-hint', 'Nog geen DM-contacten. Start een DM om bijnamen in te stellen.'));
  $('profile-modal').classList.add('open');
}
async function saveProfile() {
  const newName = $('profile-name').value.trim();
  if (!newName) return toastError('Naam mag niet leeg zijn.');
  const btn = $('btn-save-profile'); btn.disabled = true; btn.textContent = 'Opslaan…';
  try {
    if (newName !== currentUser.displayName) {
      await updateProfile(currentUser, { displayName: newName });
      await updateDoc(doc(db, 'users', currentUser.uid), { displayName: newName });
      paintMe();
    }
    document.querySelectorAll('#nickname-list input[data-uid]').forEach(inp => {
      const val = inp.value.trim();
      if (val) nicknames[inp.dataset.uid] = val; else delete nicknames[inp.dataset.uid];
    });
    saveNicknames(); closeModals();
    if (currentConvo) refreshOpenChat();
  } catch (e) { console.error(e); toastError('Opslaan mislukt: ' + e.message); }
  finally { btn.disabled = false; btn.textContent = 'Opslaan'; }
}
function refreshOpenChat() {   // re-render sidebar names + messages after a nickname change
  document.querySelectorAll('#dm-list .channel-item').forEach(item => {
    const uid = item.dataset.otheruid; if (!uid) return;
    item.querySelector('.channel-name').textContent = displayName(uid, item.dataset.realname);
  });
  if (currentConvoType) loadMessages(colName(), currentConvo);
}

// ─── Read receipts & unread ───────────────────────────────────────────────────
async function markAsRead(c, id) {
  if (!currentUser) return;
  try { await setDoc(doc(db, c, id, 'readers', currentUser.uid), { uid: currentUser.uid, readAt: serverTimestamp() }, { merge: true }); } catch {}
}
function listenReaders(c, id) {
  if (readUnsub) { readUnsub(); readUnsub = null; }
  readUnsub = onSnapshot(collection(db, c, id, 'readers'), snap => {
    const map = new Map();
    snap.forEach(d => { const r = d.data(); if (r.readAt) map.set(d.id, toMs(r.readAt)); });
    readCache.set(id, map);
    if (currentConvo === id) document.querySelectorAll('.msg-ticks[data-createdat]').forEach(t => updateTick(t, id, Number(t.dataset.createdat)));
  }, err => console.warn('readers', err.code));
}
function updateTick(node, convoId, createdMs) {
  const reads = [];
  (readCache.get(convoId) || new Map()).forEach((ms, uid) => { if (uid !== currentUser.uid) reads.push(ms); });
  const allRead = reads.length > 0 && reads.every(ms => ms >= createdMs);
  node.textContent = allRead ? '✓✓' : '✓';
  node.classList.toggle('read', allRead);
  node.title = allRead ? 'Gelezen' : 'Verzonden';
}
function watchUnread(c, id) {
  if (unreadUnsubs.has(id)) return;
  const u1 = onSnapshot(doc(db, c, id, 'readers', currentUser.uid), snap => {
    lastReadCache.set(id, snap.exists() ? toMs(snap.data().readAt) : 0); recomputeUnread(id);
  }, () => {});
  const u2 = onSnapshot(query(collection(db, c, id, 'messages'), orderBy('createdAt', 'desc'), limit(100)), snap => {
    const msgs = [];
    snap.forEach(d => { const x = d.data(); const ms = toMs(x.createdAt); if (ms) msgs.push({ uid: x.uid, createdAt: ms }); });
    msgCacheMap.set(id, msgs); recomputeUnread(id);
  }, () => {});
  unreadUnsubs.set(id, () => { u1(); u2(); });
}
function recomputeUnread(id) {
  const lastRead = lastReadCache.get(id) || 0;
  const count = (msgCacheMap.get(id) || []).filter(m => m.uid !== currentUser.uid && m.createdAt > lastRead).length;
  unreadCounts.set(id, count); refreshSidebarBadge(id);
}
function refreshSidebarBadge(id) {
  const item = document.querySelector(`.channel-item[data-id="${id}"]`); if (!item) return;
  const count = unreadCounts.get(id) || 0;
  item.classList.toggle('has-unread', count > 0);
  const pill = item.querySelector('.unread-pill'); if (pill) pill.textContent = count > 99 ? '99+' : String(count);
}

// ─── Channels ─────────────────────────────────────────────────────────────────
function loadChannels() {
  const pub = new Map(), mine = new Map();
  const render = () => {
    const list = $('channel-list'); list.replaceChildren();
    const all = new Map([...pub, ...mine]);
    const items = [...all.entries()].sort((a, b) => (toMs(a[1].createdAt) || Date.now()) - (toMs(b[1].createdAt) || Date.now()));
    if (!items.length) list.append(el('div', 'empty-hint', 'Nog geen kanalen. Maak er een met ＋'));
    items.forEach(([id, data]) => { list.append(buildChannelItem(id, data)); watchUnread('channels', id); });
  };
  // Two queries so Firestore rules can verify access (public channels + channels I'm a member of).
  listeners.push(onSnapshot(query(collection(db, 'channels'), where('private', '==', false)),
    snap => { pub.clear(); snap.forEach(d => pub.set(d.id, d.data())); render(); }, err => console.warn('channels', err.code)));
  listeners.push(onSnapshot(query(collection(db, 'channels'), where('members', 'array-contains', currentUser.uid)),
    snap => { mine.clear(); snap.forEach(d => mine.set(d.id, d.data())); render(); }, err => console.warn('channels', err.code)));
}
function buildChannelItem(id, data) {
  const item = el('div', 'channel-item' + (currentConvo === id ? ' active' : '')); item.dataset.id = id;
  item.append(el('div', 'channel-icon', data.emoji || '#'), el('span', 'channel-name', data.name || 'kanaal'));
  if (data.private) item.append(el('span', 'channel-lock', '🔒'));
  item.append(el('span', 'unread-pill', '0'));
  item.onclick = () => openChannel(id, data);
  setTimeout(() => refreshSidebarBadge(id), 0);
  return item;
}
function openChannel(id, data) {
  beginConvo(id, 'channel');
  buildChatUI(data.emoji || '#', data.name, data.private ? `Privé kanaal · ${(data.members || []).length} leden` : 'Groepskanaal');
  afterOpen('channels', id);
}
async function createChannel() {
  const name = $('new-channel-name').value.trim(), emoji = $('new-channel-emoji').value.trim() || '#';
  const isPrivate = $('channel-private').checked;
  if (!name) return toastError('Geef een kanaalnaam op.');
  const btn = $('btn-create-channel'); btn.disabled = true; btn.textContent = 'Aanmaken…';
  try {
    await addDoc(collection(db, 'channels'), {
      name, emoji, createdBy: currentUser.uid, createdAt: serverTimestamp(), private: isPrivate,
      members: isPrivate ? [currentUser.uid, ...pendingMembers.map(m => m.uid)] : []
    });
    closeModals();
  } catch (e) { console.error(e); toastError('Kanaal aanmaken mislukt: ' + e.message); }
  finally { btn.disabled = false; btn.textContent = 'Aanmaken'; }
}
function resetChannelModal() {
  $('new-channel-name').value = ''; $('new-channel-emoji').value = ''; $('channel-private').checked = false;
  $('members-section').style.display = 'none'; $('member-tags').replaceChildren(); $('member-lookup-result').style.display = 'none';
  $('member-email-input').value = ''; pendingMembers = [];
}
const lookupMember = debounce(async () => {
  const email = $('member-email-input').value.trim().toLowerCase(), res = $('member-lookup-result');
  if (!email.includes('@')) { res.style.display = 'none'; return; }
  res.style.display = 'block'; res.style.color = 'var(--text2)'; res.textContent = 'Zoeken…';
  try {
    const snap = await getDocs(query(collection(db, 'users'), where('email', '==', email)));
    if (snap.empty) { res.textContent = 'Niet gevonden.'; res.style.color = 'var(--red)'; return; }
    const user = { uid: snap.docs[0].id, ...snap.docs[0].data() };
    if (user.uid === currentUser.uid) { res.textContent = 'Dat ben jijzelf.'; res.style.color = 'var(--red)'; return; }
    if (pendingMembers.some(m => m.uid === user.uid)) { res.textContent = 'Al toegevoegd.'; res.style.color = 'var(--text3)'; return; }
    res.style.color = 'var(--green)'; res.replaceChildren('Gevonden: ');
    const strong = el('strong', null, user.displayName); strong.style.color = 'var(--text)';
    const add = el('span', null, ' — Toevoegen'); add.style.cssText = 'color:var(--accent2);cursor:pointer;';
    add.onclick = () => {
      pendingMembers.push(user);
      const tag = el('span', 'member-tag', user.displayName);
      const x = el('span', 'remove-member', '×');
      x.onclick = () => { pendingMembers = pendingMembers.filter(m => m.uid !== user.uid); tag.remove(); };
      tag.append(x); $('member-tags').append(tag);
      $('member-email-input').value = ''; res.style.display = 'none';
    };
    res.append(strong, add);
  } catch (e) { res.textContent = 'Fout: ' + e.message; res.style.color = 'var(--red)'; }
}, 500);

// ─── DMs ──────────────────────────────────────────────────────────────────────
function loadDMs() {
  listeners.push(onSnapshot(query(collection(db, 'dms'), where('members', 'array-contains', currentUser.uid)), snap => {
    const list = $('dm-list'); list.replaceChildren();
    if (snap.empty) list.append(el('div', 'empty-hint', 'Nog geen DMs. Start er een met ＋'));
    snap.forEach(d => { list.append(buildDMItem(d.id, d.data())); watchUnread('dms', d.id); });
  }, err => console.warn('dms', err.code)));
}
function buildDMItem(id, data) {
  const otherUid = data.members.find(m => m !== currentUser.uid);
  const realName = data.names?.[otherUid] || 'Onbekend';
  const item = el('div', 'channel-item' + (currentConvo === id ? ' active' : ''));
  item.dataset.id = id; item.dataset.otheruid = otherUid; item.dataset.realname = realName;
  const av = el('div', 'user-avatar'); av.style.cssText = 'width:30px;height:30px;border-radius:9px;';
  setAvatar(av, displayName(otherUid, realName), data.photos?.[otherUid] || null);
  item.append(av, el('span', 'channel-name', displayName(otherUid, realName)), el('span', 'unread-pill', '0'));
  item.onclick = () => openDM(id, otherUid, realName);
  setTimeout(() => refreshSidebarBadge(id), 0);
  return item;
}
async function lookupDMUser() {
  const email = $('dm-email').value.trim().toLowerCase(), prev = $('dm-user-preview');
  if (!email.includes('@')) { prev.style.display = 'none'; foundDMUser = null; return; }
  prev.style.display = 'block'; prev.style.color = 'var(--text2)'; prev.textContent = 'Zoeken…';
  try {
    const snap = await getDocs(query(collection(db, 'users'), where('email', '==', email)));
    if (snap.empty) { foundDMUser = null; prev.textContent = 'Niet gevonden. Heeft diegene al een account?'; prev.style.color = 'var(--red)'; }
    else {
      foundDMUser = { uid: snap.docs[0].id, ...snap.docs[0].data() };
      prev.style.color = 'var(--green)'; prev.replaceChildren('Gevonden: ');
      const s = el('strong', null, foundDMUser.displayName); s.style.color = 'var(--text)'; prev.append(s);
    }
  } catch (e) { console.error(e); prev.textContent = 'Fout: ' + e.message; prev.style.color = 'var(--red)'; foundDMUser = null; }
}
async function startDM() {
  if (!foundDMUser) await lookupDMUser();
  if (!foundDMUser) return toastError('Geen gebruiker gevonden.');
  if (foundDMUser.uid === currentUser.uid) return toastError('Je kunt jezelf geen DM sturen!');
  const btn = $('btn-start-dm'); btn.disabled = true; btn.textContent = 'Starten…';
  try {
    const members = [currentUser.uid, foundDMUser.uid].sort(), dmId = members.join('_'), ref = doc(db, 'dms', dmId);
    const names = { [currentUser.uid]: currentUser.displayName || currentUser.email, [foundDMUser.uid]: foundDMUser.displayName };
    if (!(await getDoc(ref)).exists()) await setDoc(ref, { members, names, createdAt: serverTimestamp() });
    closeModals();
    openDM(dmId, foundDMUser.uid, foundDMUser.displayName);
  } catch (e) { console.error(e); toastError('DM starten mislukt: ' + e.message); }
  finally { btn.disabled = false; btn.textContent = 'Start chat'; }
}
function openDM(id, otherUid, realName) {
  beginConvo(id, 'dm');
  buildChatUI('💬', displayName(otherUid, realName), 'Direct message');
  afterOpen('dms', id);
}

// ─── Opening a conversation ───────────────────────────────────────────────────
function beginConvo(id, type) {
  document.querySelectorAll('.channel-item').forEach(i => i.classList.toggle('active', i.dataset.id === id));
  currentConvo = id; currentConvoType = type; staged = []; replyTo = null;
  unreadCounts.set(id, 0); refreshSidebarBadge(id);
  if (isMobile()) closeSidebar();
}
function afterOpen(c, id) {
  loadMessages(c, id);
  if (typingUnsub) { typingUnsub(); typingUnsub = null; }
  listenTyping(c, id); markAsRead(c, id); listenReaders(c, id);
  $('msg-input')?.focus();
}

// ─── Chat UI ──────────────────────────────────────────────────────────────────
function buildChatUI(icon, name, meta) {
  $('main').innerHTML = `
    <div class="chat-header">
      <button type="button" class="icon-btn" id="btn-toggle-sidebar" aria-label="Menu">☰</button>
      <div class="chat-header-icon" id="ch-icon"></div>
      <div class="chat-header-info"><div class="chat-header-name" id="ch-name"></div><div class="chat-header-meta" id="ch-meta"></div></div>
    </div>
    <div class="messages-container" id="messages"></div>
    <div class="typing-indicator"><div class="typing-dots" id="typing-dots"><span></span><span></span><span></span></div><span id="typing-text"></span></div>
    <div class="composer">
      <div class="reply-bar" id="reply-bar"><span class="reply-bar-text"><span class="reply-bar-name" id="reply-bar-name"></span><span id="reply-bar-text"></span></span><span class="reply-close" id="reply-close">×</span></div>
      <div class="staged" id="staged"></div>
      <div class="upload-bar" id="upload-bar"><div class="upload-fill" id="upload-fill"></div></div>
      <div class="input-box">
        <button type="button" class="attach-btn" id="attach-btn" title="Bestand versturen">📎</button>
        <textarea id="msg-input" rows="1" placeholder="Stuur een bericht…"></textarea>
        <button type="button" class="send-btn" id="send-btn" title="Verstuur">↑</button>
      </div>
    </div>`;
  $('ch-icon').textContent = icon; $('ch-name').textContent = name; $('ch-meta').textContent = meta;
  $('btn-toggle-sidebar').onclick = toggleSidebar;
  const input = $('msg-input');
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMessage(); } });
  input.addEventListener('input', () => { autoResize(input); handleTypingInput(); });
  input.addEventListener('paste', handlePaste);
  $('send-btn').onclick = sendMessage;
  $('attach-btn').onclick = () => $('file-input').click();
  $('reply-close').onclick = clearReply;
}
function autoResize(t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 140) + 'px'; }

// ─── Reply ────────────────────────────────────────────────────────────────────
function setReply(msg, msgId) {
  const text = msg.text || (msg.file ? '📎 ' + msg.file.name : '📷 Afbeelding');
  replyTo = { id: msgId, text, displayName: msg.displayName || 'Onbekend' };
  $('reply-bar-name').textContent = replyTo.displayName + ': ';
  $('reply-bar-text').textContent = text.length > 60 ? text.slice(0, 60) + '…' : text;
  $('reply-bar').classList.add('visible'); $('msg-input')?.focus();
}
function clearReply() { replyTo = null; $('reply-bar')?.classList.remove('visible'); }

// ─── Staged files (attach / paste / drag & drop) ──────────────────────────────
function addFiles(fileList) {
  if (!currentConvo) return;
  for (const f of fileList) {
    if (f.size === 0) { toastError(`"${f.name}" is leeg.`); continue; }
    if (f.size > MAX_BYTES) { toastError(`"${f.name}" is te groot (${fmtSize(f.size)}). Maximaal ${APP_SETTINGS.maxFileMB} MB.`); continue; }
    staged.push(f);
  }
  renderStaged(); $('msg-input')?.focus();
}
function renderStaged() {
  const box = $('staged'); if (!box) return;
  box.replaceChildren();
  staged.forEach((f, i) => {
    const chip = el('div', 'staged-chip');
    const x = el('span', 'staged-x', '×'); x.title = 'Verwijderen'; x.onclick = () => { staged.splice(i, 1); renderStaged(); };
    chip.append(el('span', null, fileIcon(f.type, f.name)), el('span', 'staged-name', f.name), el('span', 'staged-size', fmtSize(f.size)), x);
    box.append(chip);
  });
  box.classList.toggle('visible', staged.length > 0);
}
function handlePaste(e) {
  const files = [...(e.clipboardData?.files || [])];
  if (!files.length) return;
  e.preventDefault();
  addFiles(files.map(f => f.name && f.name !== 'image.png' ? f : new File([f], `plaatje-${Date.now()}.${(f.type.split('/')[1] || 'png')}`, { type: f.type })));
}
function setProgress(p) {
  const bar = $('upload-bar'), fill = $('upload-fill'); if (!bar) return;
  bar.classList.toggle('active', p != null); if (fill) fill.style.width = Math.round((p || 0) * 100) + '%';
}

// ─── Messages ─────────────────────────────────────────────────────────────────
function loadMessages(c, id) {
  if (msgUnsub) { msgUnsub(); msgUnsub = null; }
  let firstLoad = true;
  msgUnsub = onSnapshot(query(collection(db, c, id, 'messages'), orderBy('createdAt', 'desc'), limit(150)), snap => {
    if (firstLoad) {
      firstLoad = false;
      const box = $('messages'); if (!box) return;
      box.replaceChildren(); lastDateStr = ''; lastSenderId = '';
      [...snap.docs].reverse().forEach(d => appendMessage(d.data(), d.id, id, box));
      box.scrollTop = box.scrollHeight; return;
    }
    snap.docChanges().forEach(ch => {
      if (ch.type !== 'added') return;
      const data = ch.doc.data(), box = $('messages');
      if (box) { const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 140 || data.uid === currentUser.uid; appendMessage(data, ch.doc.id, id, box); if (atBottom) box.scrollTop = box.scrollHeight; }
      if (data.uid === currentUser.uid) return;
      if (currentConvo === id && document.hasFocus()) { markAsRead(c, id); unreadCounts.set(id, 0); refreshSidebarBadge(id); }
      else {
        const who = displayName(data.uid, data.displayName) || 'Nieuw bericht';
        const preview = data.text || (data.file ? '📎 ' + data.file.name : '📷 Afbeelding');
        showToast(who, preview, id);
        if (!document.hasFocus() || document.hidden) sendBrowserNotif(who, preview, id);
      }
    });
  }, err => { console.warn('messages', err.code); toastError('Berichten laden mislukt (' + err.code + ').'); });
}
window.addEventListener('focus', () => {
  if (currentConvo && currentConvoType) { markAsRead(colName(), currentConvo); unreadCounts.set(currentConvo, 0); refreshSidebarBadge(currentConvo); }
});

function appendMessage(data, docId, convoId, box) {
  const ts = data.createdAt?.toDate?.() || new Date(), tsMs = ts.getTime(), dateStr = ts.toDateString();
  if (dateStr !== lastDateStr) {
    box.append(el('div', 'date-sep', ts.toLocaleDateString('nl-NL', { weekday: 'long', month: 'long', day: 'numeric' })));
    lastDateStr = dateStr; lastSenderId = '';
  }
  const isOwn = data.uid === currentUser.uid, showHeader = data.uid !== lastSenderId;
  lastSenderId = data.uid;
  const row = el('div', 'msg-row' + (isOwn ? ' own' : '')); row.dataset.msgid = docId;
  const av = el('div', showHeader ? 'msg-avatar' : 'msg-avatar placeholder');
  if (showHeader) setAvatar(av, displayName(data.uid, data.displayName), data.photoURL || null);
  const content = el('div', 'msg-content');
  if (showHeader) {
    const h = el('div', 'msg-header');
    h.append(el('span', 'msg-name', isOwn ? 'Jij' : displayName(data.uid, data.displayName)));
    if (nicknames[data.uid] && !isOwn) h.append(el('span', 'msg-nick', `(${data.displayName || ''})`));
    h.append(el('span', 'msg-time', fmtTime(ts)));
    content.append(h);
  }
  if (data.replyTo) {
    const q = el('div', 'msg-reply-quote');
    q.append(el('div', 'msg-reply-quote-name', data.replyTo.displayName), el('div', 'msg-reply-quote-text', data.replyTo.text));
    q.onclick = () => scrollToMessage(data.replyTo.id);
    content.append(q);
  }
  const f = data.file;
  if (f) {
    if ((f.type || '').startsWith('image/')) content.append(buildImage(f.url));
    else content.append(buildFileCard(f));
  } else if (data.imageURL) content.append(buildImage(data.imageURL));   // messages from the old ImgBB version
  if (data.text) { const b = el('div', 'msg-bubble'); linkify(data.text, b); content.append(b); }
  if (isOwn) {
    const meta = el('div', 'msg-meta'), tick = el('span', 'msg-ticks', '✓');
    tick.dataset.createdat = String(tsMs); tick.title = 'Verzonden';
    meta.append(tick); content.append(meta); updateTick(tick, convoId, tsMs);
  }
  const actions = el('div', 'msg-actions'), rb = el('button', 'msg-action-btn', '↩');
  rb.type = 'button'; rb.title = 'Beantwoorden'; rb.onclick = e => { e.stopPropagation(); setReply(data, docId); };
  actions.append(rb);
  row.append(av, content, actions); box.append(row);
}
function buildImage(url) {
  const img = el('img', 'msg-image'); img.src = url; img.loading = 'lazy'; img.alt = 'Afbeelding';
  img.onclick = () => { $('lightbox-img').src = url; $('lightbox').classList.add('open'); };
  return img;
}
function buildFileCard(f) {
  const a = el('a', 'file-card'); a.href = f.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.download = f.name;
  const info = el('div', 'file-info');
  info.append(el('div', 'file-name', f.name), el('div', 'file-size', fmtSize(f.size || 0)));
  a.append(el('div', 'file-icon', fileIcon(f.type, f.name)), info, el('div', 'file-dl', '⬇'));
  return a;
}
function scrollToMessage(id) {
  const row = document.querySelector(`.msg-row[data-msgid="${id}"]`); if (!row) return;
  row.scrollIntoView({ behavior: 'smooth', block: 'center' });
  row.style.background = 'var(--accent-glow)'; setTimeout(() => row.style.background = '', 1500);
}

// ─── Sending (text + files) ───────────────────────────────────────────────────
// Files are uploaded straight from the browser to Cloudinary (free plan, unsigned upload preset).
function uploadFile(file, c, convo, onProgress) {
  return new Promise((resolve, reject) => {
    if (!CLOUDINARY.cloudName || CLOUDINARY.cloudName.startsWith('YOUR_') || !CLOUDINARY.uploadPreset || CLOUDINARY.uploadPreset.startsWith('YOUR_')) {
      return reject(new Error('Cloudinary is nog niet ingesteld. Vul cloudName en uploadPreset in js/config.js in (zie README).'));
    }
    const fd = new FormData();
    fd.append('file', file);
    fd.append('upload_preset', CLOUDINARY.uploadPreset);
    fd.append('folder', `kkk/${c}`);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `https://api.cloudinary.com/v1_1/${encodeURIComponent(CLOUDINARY.cloudName)}/auto/upload`);
    xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onerror = () => reject(new Error('Geen verbinding met Cloudinary.'));
    xhr.onload = () => {
      let json = {};
      try { json = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300 && json.secure_url) {
        resolve({ url: json.secure_url, name: file.name, size: file.size, type: file.type || '', path: json.public_id || '' });
      } else {
        reject(new Error(json.error?.message || `Upload mislukt (${xhr.status}).`));
      }
    };
    xhr.send(fd);
  });
}
function uploadErrorText(e) {
  const m = e?.message || 'Upload mislukt.';
  if (/preset/i.test(m)) return 'Cloudinary: upload preset niet gevonden of niet "Unsigned". Controleer js/config.js en de README. (' + m + ')';
  if (/cloud name/i.test(m)) return 'Cloudinary: cloud name klopt niet. Controleer js/config.js.';
  if (/size|large/i.test(m)) return 'Bestand is te groot voor het gratis Cloudinary-plan (max ' + APP_SETTINGS.maxFileMB + ' MB).';
  return m;
}
async function sendMessage() {
  if (sending || !currentConvo) return;
  const input = $('msg-input'); if (!input) return;
  const text = input.value.trim(), files = staged.slice();
  if (!text && !files.length) return;
  const c = colName(), convo = currentConvo;
  const reply = replyTo ? { ...replyTo } : null;
  const base = () => ({ uid: currentUser.uid, displayName: currentUser.displayName || currentUser.email, photoURL: currentUser.photoURL || null, createdAt: serverTimestamp() });
  const messages = collection(db, c, convo, 'messages');

  sending = true; $('send-btn').disabled = true; $('attach-btn').disabled = true;
  input.value = ''; autoResize(input); clearReply(); clearTypingStatus();
  let sent = 0;
  try {
    if (!files.length) {
      await addDoc(messages, { ...base(), text, ...(reply ? { replyTo: reply } : {}) });
    } else {
      for (let i = 0; i < files.length; i++) {
        const meta = await uploadFile(files[i], c, convo, p => setProgress((i + p) / files.length));
        await addDoc(messages, { ...base(), file: meta, ...(i === 0 && text ? { text } : {}), ...(i === 0 && reply ? { replyTo: reply } : {}) });
        sent++;
      }
    }
    staged = []; renderStaged();
  } catch (e) {
    console.error(e);
    staged = files.slice(sent); renderStaged();       // keep the unsent files so the user can retry
    if (!sent && text && $('msg-input') && !$('msg-input').value) $('msg-input').value = text;
    toastError(files.length ? uploadErrorText(e) : 'Versturen mislukt: ' + (e.message || e.code));
  } finally {
    sending = false; setProgress(null);
    const sb = $('send-btn'), ab = $('attach-btn'); if (sb) sb.disabled = false; if (ab) ab.disabled = false;
  }
}

// ─── Typing ───────────────────────────────────────────────────────────────────
function typingRef() { return currentConvo ? doc(db, colName(), currentConvo, 'typing', currentUser.uid) : null; }
async function setTypingStatus(on) {
  const ref = typingRef(); if (!ref) return;
  try { on ? await setDoc(ref, { uid: currentUser.uid, name: currentUser.displayName || currentUser.email, at: serverTimestamp() }, { merge: true }) : await deleteDoc(ref); } catch {}
}
function handleTypingInput() {
  if (!isTyping) { isTyping = true; setTypingStatus(true); }
  clearTimeout(typingTimer); typingTimer = setTimeout(() => { isTyping = false; setTypingStatus(false); }, 2500);
}
function clearTypingStatus() { clearTimeout(typingTimer); if (isTyping) { isTyping = false; setTypingStatus(false); } }
function listenTyping(c, id) {
  typingUnsub = onSnapshot(collection(db, c, id, 'typing'), snap => {
    const now = Date.now();
    const others = snap.docs.filter(d => d.id !== currentUser.uid && (!d.data().at || now - toMs(d.data().at) < 15000)).map(d => d.data().name || 'Iemand');
    const dots = $('typing-dots'), text = $('typing-text'); if (!dots || !text) return;
    dots.classList.toggle('visible', others.length > 0);
    text.textContent = !others.length ? '' : others.length === 1 ? `${others[0]} is aan het typen…` : `${others.join(', ')} zijn aan het typen…`;
  }, () => {});
}

// ─── Modals & wiring ──────────────────────────────────────────────────────────
function closeModals() { document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('open')); }

$('tab-login').onclick = () => switchTab('login');
$('tab-signup').onclick = () => switchTab('signup');
$('login-form').addEventListener('submit', doLogin);
$('signup-form').addEventListener('submit', doSignup);
$('btn-forgot').onclick = doForgot;
$('btn-signout').onclick = () => { clearTypingStatus(); signOut(auth); };
$('user-bar').onclick = e => { if (!e.target.closest('#btn-signout')) openProfileModal(); };
$('btn-cancel-profile').onclick = closeModals;
$('btn-save-profile').onclick = saveProfile;
$('btn-new-channel').onclick = () => { resetChannelModal(); $('channel-modal').classList.add('open'); setTimeout(() => $('new-channel-name').focus(), 50); };
$('channel-private').onchange = e => { $('members-section').style.display = e.target.checked ? 'block' : 'none'; };
$('member-email-input').addEventListener('input', lookupMember);
$('btn-cancel-channel').onclick = closeModals;
$('btn-create-channel').onclick = createChannel;
$('new-channel-name').addEventListener('keydown', e => { if (e.key === 'Enter') createChannel(); });
$('btn-new-dm').onclick = () => { $('dm-email').value = ''; $('dm-user-preview').style.display = 'none'; foundDMUser = null; $('dm-modal').classList.add('open'); setTimeout(() => $('dm-email').focus(), 50); };
$('btn-cancel-dm').onclick = closeModals;
$('btn-start-dm').onclick = startDM;
$('dm-email').addEventListener('input', debounce(lookupDMUser, 500));
$('btn-menu-empty').onclick = toggleSidebar;
$('scrim').onclick = closeSidebar;
$('lightbox').onclick = () => $('lightbox').classList.remove('open');
$('file-input').addEventListener('change', e => { addFiles([...e.target.files]); e.target.value = ''; });
document.addEventListener('click', e => { if (e.target.classList.contains('modal-overlay')) closeModals(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeModals(); $('lightbox').classList.remove('open'); } });

// drag & drop files anywhere on the chat area
const main = $('main');
let dragDepth = 0;
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
main.addEventListener('dragenter', e => { if (currentConvo && hasFiles(e)) { e.preventDefault(); dragDepth++; main.classList.add('dragging'); } });
main.addEventListener('dragover', e => { if (currentConvo && hasFiles(e)) e.preventDefault(); });
main.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) main.classList.remove('dragging'); });
main.addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault(); dragDepth = 0; main.classList.remove('dragging');
  if (currentConvo) addFiles([...e.dataTransfer.files]);
});
window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });   // don't let the browser open dropped files
window.addEventListener('drop', e => { if (hasFiles(e)) e.preventDefault(); });
