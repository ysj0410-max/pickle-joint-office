/* ─────────────────────────────────────────────────────────────
   합동 비서실 (Pickle Joint Office)
   - Firebase Auth(이메일/비밀번호) + Firestore 실시간 채팅·작업 보드
   - firebaseConfig 는 이 브라우저의 localStorage 에만 저장됩니다.
   ───────────────────────────────────────────────────────────── */
(function () {
  "use strict";

  const CONFIG_KEY = "pickle_office_fb_config_v1";
  const SENDER_KEY = "pickle_office_sender_v1";
  const FB_VERSION = "10.12.4";
  const MAX_MESSAGES = 100;
  const MAX_TASKS = 300;

  const SENDERS = ["수정", "여르미", "감자"];
  const ASSIGNEES = ["여르미", "감자", "함께", "수정"];
  // 예전 이름(태블릿피클)으로 저장된 글·작업도 '감자'로 보이게 합니다.
  const RENAMED = { "태블릿피클": "감자", "태블릿 피클": "감자" };
  function normalizeName(value) {
    const v = typeof value === "string" ? value.trim() : "";
    return RENAMED[v] || v;
  }
  const STATUS_LABEL = { todo: "대기", doing: "진행중", done: "완료" };
  const STATUS_NEXT = { todo: "doing", doing: "done", done: "todo" };

  const RULES_TEXT = [
    "rules_version = '2';",
    "service cloud.firestore {",
    "  match /databases/{database}/documents {",
    "",
    "    // 로그인한 사람만 읽고 쓸 수 있습니다.",
    "    function signedIn() {",
    "      return request.auth != null;",
    "    }",
    "",
    "    // ── 합동 비서실 채팅 ──────────────────────────────",
    "    match /office_messages/{messageId} {",
    "      allow read: if signedIn();",
    "      allow create: if signedIn()",
    "        && request.resource.data.text is string",
    "        && request.resource.data.text.size() > 0",
    "        && request.resource.data.text.size() <= 2000",
    "        && request.resource.data.sender in ['수정', '여르미', '감자', '태블릿피클'];",
    "      allow update: if false;",
    "      allow delete: if signedIn();",
    "    }",
    "",
    "    // ── 공유 작업 보드 ────────────────────────────────",
    "    match /office_tasks/{taskId} {",
    "      allow read: if signedIn();",
    "      allow create, update: if signedIn()",
    "        && request.resource.data.title is string",
    "        && request.resource.data.title.size() > 0",
    "        && request.resource.data.title.size() <= 200",
    "        && request.resource.data.status in ['todo', 'doing', 'done']",
    "        && request.resource.data.assignee in ['여르미', '감자', '태블릿피클', '함께', '수정'];",
    "      allow delete: if signedIn();",
    "    }",
    "",
    "    // ── 새 글 알림용 핑 (본문·개인 내용 없음) ──────────────",
    "    // 비서실에 새 글이 올라오면 sender·mentions·시각만 남깁니다.",
    "    // 감시 프로그램이 로그인 없이 이 문서 하나만 읽어 새 글을 확인합니다.",
    "    match /office_meta/ping {",
    "      allow get: if true;",
    "      allow list: if false;",
    "      allow create, update: if signedIn()",
    "        && request.resource.data.sender in ['수정', '여르미', '감자', '태블릿피클'];",
    "      allow delete: if false;",
    "    }",
    "",
    "    // 그 밖의 경로는 모두 차단합니다.",
    "    match /{document=**} {",
    "      allow read, write: if false;",
    "    }",
    "  }",
    "}",
    ""
  ].join("\n");

  /* ── DOM ────────────────────────────────────────────────── */
  const $ = (id) => document.getElementById(id);
  const el = {
    setupScreen: $("setupScreen"),
    authScreen: $("authScreen"),
    appScreen: $("appScreen"),

    configInput: $("configInput"),
    configError: $("configError"),
    saveConfigBtn: $("saveConfigBtn"),

    authForm: $("authForm"),
    authSub: $("authSub"),
    emailInput: $("emailInput"),
    passwordInput: $("passwordInput"),
    authError: $("authError"),
    authSubmitBtn: $("authSubmitBtn"),
    authSwitchText: $("authSwitchText"),
    authSwitchBtn: $("authSwitchBtn"),
    authBackBtn: $("authBackBtn"),

    fbBadge: $("fbBadge"),
    btnSettings: $("btnSettings"),
    btnLogout: $("btnLogout"),

    messages: $("messages"),
    chatStatus: $("chatStatus"),
    mentionChips: $("mentionChips"),
    senderSelect: $("senderSelect"),
    msgInput: $("msgInput"),
    sendBtn: $("sendBtn"),

    tasks: $("tasks"),
    taskStatus: $("taskStatus"),
    taskForm: $("taskForm"),
    taskTitle: $("taskTitle"),
    taskAssignee: $("taskAssignee"),
    statusFilters: $("statusFilters"),
    assigneeFilter: $("assigneeFilter"),

    settingsModal: $("settingsModal"),
    settingsConn: $("settingsConn"),
    settingsConnBadge: $("settingsConnBadge"),
    settingsUser: $("settingsUser"),
    btnLogout2: $("btnLogout2"),
    configEdit: $("configEdit"),
    configEditError: $("configEditError"),
    saveConfigBtn2: $("saveConfigBtn2"),
    rulesPreview: $("rulesPreview"),
    copyRulesBtn: $("copyRulesBtn"),
    resetConfigBtn: $("resetConfigBtn"),
    toast: $("toast")
  };

  /* ── 상태 ───────────────────────────────────────────────── */
  const state = {
    config: null,
    auth: null,
    db: null,
    user: null,
    fb: null,
    unsubMessages: null,
    unsubTasks: null,
    messages: [],
    tasks: [],
    statusFilter: "all",
    assigneeFilter: "all",
    authMode: "login",
    starting: false,
    chatLoaded: false,
    tasksLoaded: false,
    openNoteId: null,
    authErrorText: ""
  };

  /* ── 유틸 ───────────────────────────────────────────────── */
  function show(screen) {
    el.setupScreen.hidden = screen !== "setup";
    el.authScreen.hidden = screen !== "auth";
    el.appScreen.hidden = screen !== "app";
  }

  let toastTimer = null;
  function toast(message) {
    el.toast.textContent = message;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.toast.hidden = true; }, 2600);
  }

  function maskProject(config) {
    if (!config) return "-";
    return config.projectId ? "프로젝트: " + config.projectId : "연결됨";
  }

  function setConnBadge(on, error) {
    const cls = error ? "err" : on ? "on" : "off";
    const text = error ? "🔴 연결 오류" : on ? "🟢 연결됨" : "⚪ 연결 필요";
    [el.fbBadge, el.settingsConnBadge].forEach((b) => {
      if (!b) return;
      b.className = "badge " + cls;
      b.textContent = text;
    });
  }

  function pad(n) { return n < 10 ? "0" + n : String(n); }

  function timeLabel(value) {
    let date = null;
    if (value && typeof value.toDate === "function") date = value.toDate();
    else if (value instanceof Date) date = value;
    if (!date || isNaN(date.getTime())) return "";
    const now = new Date();
    const sameDay =
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate();
    const hm = pad(date.getHours()) + ":" + pad(date.getMinutes());
    if (sameDay) return hm;
    return date.getMonth() + 1 + "월 " + date.getDate() + "일 " + hm;
  }

  function dayKey(value) {
    let date = null;
    if (value && typeof value.toDate === "function") date = value.toDate();
    else if (value instanceof Date) date = value;
    if (!date || isNaN(date.getTime())) return "";
    return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
  }

  function dayLabel(value) {
    let date = null;
    if (value && typeof value.toDate === "function") date = value.toDate();
    else if (value instanceof Date) date = value;
    if (!date || isNaN(date.getTime())) return "";
    const now = new Date();
    const sameDay =
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate();
    if (sameDay) return "오늘";
    return date.getFullYear() + "년 " + (date.getMonth() + 1) + "월 " + date.getDate() + "일";
  }

  /* ── firebaseConfig 파서 ─────────────────────────────────
     "const firebaseConfig = {...};" 같은 코드 조각과 순수 JSON 모두 지원 */
  function parseFirebaseConfig(raw) {
    if (!raw || !String(raw).trim()) {
      throw new Error("firebaseConfig 내용을 붙여넣어 주세요.");
    }
    let text = String(raw).trim();

    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start === -1 || end === -1 || end <= start) {
      throw new Error("중괄호 { } 로 둘러싸인 firebaseConfig 객체를 찾지 못했습니다.");
    }
    let body = text.slice(start + 1, end);

    // 주석 제거 (줄 맨 앞 // 또는 /* */ 블록만 — URL 안의 // 는 건드리지 않음)
    body = body
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^[ \t]*\/\/.*$/gm, "");

    // 작은따옴표 → 큰따옴표, 끝에 남은 쉼표 제거
    body = body.replace(/'/g, '"');

    // 따옴표 없는 키에 따옴표 붙이기 (객체 앞뒤 중괄호까지 붙인 뒤 처리)
    let jsonText = "{" + body + "}";
    jsonText = jsonText.replace(/,\s*([}\]])/g, "$1");
    jsonText = jsonText.replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":');

    let obj;
    try {
      obj = JSON.parse(jsonText);
    } catch (err) {
      throw new Error("firebaseConfig 형식을 읽지 못했습니다. Firebase 콘솔에서 복사한 내용을 그대로 붙여넣어 주세요.");
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      throw new Error("firebaseConfig 객체가 올바르지 않습니다.");
    }

    const required = ["apiKey", "authDomain", "projectId"];
    const missing = required.filter((k) => !obj[k] || typeof obj[k] !== "string");
    if (missing.length) {
      throw new Error(
        "필수 항목이 빠졌습니다: " + missing.join(", ") +
        "\nFirebase 콘솔 → 프로젝트 설정 → 내 앱 → SDK 설정 및 구성에서 전체를 복사해 주세요."
      );
    }
    if (obj.projectId && obj.projectId.indexOf("http") === 0) {
      throw new Error("projectId 값이 올바르지 않습니다. firebaseConfig 객체를 다시 확인해 주세요.");
    }

    const clean = {};
    Object.keys(obj).forEach((k) => {
      const v = obj[k];
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") clean[k] = v;
      else if (v && typeof v === "object" && !Array.isArray(v)) clean[k] = v;
    });
    return clean;
  }

  function readConfig() {
    try {
      const raw = localStorage.getItem(CONFIG_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.apiKey || !parsed.projectId) return null;
      return parsed;
    } catch (err) {
      return null;
    }
  }

  function writeConfig(config) {
    try {
      localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
      return true;
    } catch (err) {
      return false;
    }
  }

  function clearConfig() {
    try { localStorage.removeItem(CONFIG_KEY); } catch (err) { /* noop */ }
  }

  /* ── Firebase 초기화 ─────────────────────────────────────── */
  async function loadFirebaseSdk() {
    const base = "https://www.gstatic.com/firebasejs/" + FB_VERSION + "/";
    const [appMod, authMod, fsMod] = await Promise.all([
      import(base + "firebase-app.js"),
      import(base + "firebase-auth.js"),
      import(base + "firebase-firestore.js")
    ]);
    return { appMod, authMod, fsMod };
  }

  async function initFirebase(config) {
    if (!config) { show("setup"); return; }
    state.config = config;
    el.settingsConn.textContent = maskProject(config);

    let sdk;
    try {
      sdk = await loadFirebaseSdk();
    } catch (err) {
      show("setup");
      el.configError.hidden = false;
      el.configError.textContent =
        "Firebase SDK를 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 새로고침해 주세요.";
      return;
    }
    state.fb = sdk;

    try {
      const app = sdk.appMod.getApps().length
        ? sdk.appMod.getApp()
        : sdk.appMod.initializeApp(config);
      state.auth = sdk.authMod.getAuth(app);
      state.db = sdk.fsMod.getFirestore(app);
    } catch (err) {
      show("setup");
      el.configError.hidden = false;
      el.configError.textContent =
        "Firebase 연결에 실패했습니다: " + (err && err.message ? err.message : "알 수 없는 오류");
      return;
    }

    state.authErrorText = "";
    sdk.authMod.onAuthStateChanged(state.auth, (user) => {
      state.user = user;
      if (user) {
        el.emailInput.value = user.email || "";
        show("app");
        startRealtime();
        updateSettingsModal();
      } else {
        stopRealtime();
        show("auth");
        setConnBadge(false, false);
        updateSettingsModal();
      }
    });

    // 저장된 로그인 세션이 있으면 onAuthStateChanged 가 곧 앱 화면으로 바꿉니다.
    show("auth");
  }

  /* ── 실시간 구독 ────────────────────────────────────────── */
  function stopRealtime() {
    if (state.unsubMessages) { try { state.unsubMessages(); } catch (e) {} state.unsubMessages = null; }
    if (state.unsubTasks) { try { state.unsubTasks(); } catch (e) {} state.unsubTasks = null; }
    state.messages = [];
    state.tasks = [];
    state.chatLoaded = false;
    state.tasksLoaded = false;
    renderMessages();
    renderTasks();
  }

  function handleFirestoreError(scope, err) {
    console.error("[" + scope + "]", err);
    const code = (err && err.code) || "";
    setConnBadge(false, true);
    if (code === "permission-denied") {
      toast("권한 오류: Firestore 규칙을 게시했는지 확인해 주세요.");
      if (scope === "messages") el.chatStatus.textContent = "권한 오류 — 보안 규칙 확인 필요";
      if (scope === "tasks") el.taskStatus.textContent = "권한 오류 — 보안 규칙 확인 필요";
    } else {
      toast("Firestore 연결 오류가 발생했습니다.");
      if (scope === "messages") el.chatStatus.textContent = "연결 오류";
      if (scope === "tasks") el.taskStatus.textContent = "연결 오류";
    }
  }

  function startRealtime() {
    if (!state.db || !state.user) return;
    stopRealtime();
    const { collection, query, orderBy, limit, onSnapshot } = state.fb.fsMod;

    el.chatStatus.textContent = "불러오는 중…";
    el.taskStatus.textContent = "불러오는 중…";

    const msgQuery = query(
      collection(state.db, "office_messages"),
      orderBy("createdAt", "desc"),
      limit(MAX_MESSAGES)
    );
    state.unsubMessages = onSnapshot(
      msgQuery,
      (snap) => {
        const list = snap.docs.map((d) => Object.assign({ id: d.id }, d.data())).reverse();
        state.messages = list;
        state.chatLoaded = true;
        setConnBadge(true, false);
        renderMessages();
      },
      (err) => handleFirestoreError("messages", err)
    );

    const taskQuery = query(
      collection(state.db, "office_tasks"),
      orderBy("updatedAt", "desc"),
      limit(MAX_TASKS)
    );
    state.unsubTasks = onSnapshot(
      taskQuery,
      (snap) => {
        state.tasks = snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
        state.tasksLoaded = true;
        setConnBadge(true, false);
        renderTasks();
      },
      (err) => handleFirestoreError("tasks", err)
    );
  }

  /* ── 채팅 렌더 ─────────────────────────────────────────── */
  function appendTextWithMentions(target, text) {
    const re = /@(여르미|감자|태블릿\s?피클|전체)/g;
    let last = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) target.appendChild(document.createTextNode(text.slice(last, m.index)));
      const span = document.createElement("span");
      span.className = "mention";
      span.textContent = "@" + normalizeName(m[1].replace(/\s/g, ""));
      target.appendChild(span);
      last = m.index + m[0].length;
    }
    if (last < text.length) target.appendChild(document.createTextNode(text.slice(last)));
  }

  function senderKey(sender) {
    const key = normalizeName(sender);
    if (key === "여르미" || key === "감자" || key === "수정") return key;
    return "수정";
  }

  function assigneeKey(assignee) {
    const key = normalizeName(assignee);
    return ASSIGNEES.indexOf(key) >= 0 ? key : "함께";
  }

  function renderMessages() {
    const box = el.messages;
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    box.textContent = "";

    if (!state.chatLoaded) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = state.user ? "채팅을 불러오는 중…" : "로그인하면 채팅이 표시됩니다.";
      box.appendChild(empty);
      return;
    }

    if (!state.messages.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      const big = document.createElement("span");
      big.className = "big";
      big.textContent = "💬";
      empty.appendChild(big);
      empty.appendChild(document.createTextNode("아직 대화가 없어요."));
      empty.appendChild(document.createElement("br"));
      empty.appendChild(document.createTextNode("첫 메시지를 남겨 보세요."));
      box.appendChild(empty);
      el.chatStatus.textContent = "대화 0개";
      return;
    }

    let lastDay = "";
    state.messages.forEach((msg) => {
      const text = typeof msg.text === "string" ? msg.text : "";
      const key = senderKey(msg.sender);
      const dk = dayKey(msg.createdAt);
      if (dk && dk !== lastDay) {
        lastDay = dk;
        const sep = document.createElement("div");
        sep.className = "day-sep";
        sep.textContent = dayLabel(msg.createdAt);
        box.appendChild(sep);
      }

      const row = document.createElement("div");
      row.className = "msg" + (key === "수정" ? " me" : "");
      row.dataset.sender = key;

      const avatar = document.createElement("div");
      avatar.className = "avatar";
      avatar.textContent = key === "수정" ? "수" : key === "여르미" ? "여" : "감";
      avatar.setAttribute("aria-hidden", "true");

      const body = document.createElement("div");
      body.className = "msg-body";

      const meta = document.createElement("div");
      meta.className = "msg-meta";
      const name = document.createElement("span");
      name.className = "msg-name";
      name.textContent = key === "수정" ? "수정" : key;
      const time = document.createElement("span");
      time.textContent = timeLabel(msg.createdAt);
      meta.appendChild(name);
      if (time.textContent) meta.appendChild(time);

      const bubble = document.createElement("div");
      bubble.className = "bubble";
      appendTextWithMentions(bubble, text);

      const del = document.createElement("button");
      del.className = "msg-del";
      del.type = "button";
      del.title = "메시지 삭제";
      del.setAttribute("aria-label", "메시지 삭제");
      del.textContent = "✕";
      del.addEventListener("click", () => deleteMessage(msg, text));
      bubble.appendChild(del);

      body.appendChild(meta);
      body.appendChild(bubble);
      row.appendChild(avatar);
      row.appendChild(body);
      box.appendChild(row);
    });

    el.chatStatus.textContent = "대화 " + state.messages.length + "개";
    if (nearBottom) box.scrollTop = box.scrollHeight;
  }

  async function sendMessage() {
    const text = el.msgInput.value.trim();
    if (!text) { el.msgInput.focus(); return; }
    if (!state.db || !state.user) { toast("로그인 후 이용할 수 있습니다."); return; }
    const sender = senderSelectValue();
    const { addDoc, collection, serverTimestamp } = state.fb.fsMod;
    const mentions = Array.from(
      new Set((text.match(/@(여르미|감자|태블릿\s?피클|전체)/g) || []).map((m) => normalizeName(m.replace(/@|\s/g, ""))))
    );

    el.sendBtn.disabled = true;
    try {
      await addDoc(collection(state.db, "office_messages"), {
        text: text,
        sender: sender,
        mentions: mentions,
        uid: state.user.uid,
        email: state.user.email || "",
        createdAt: serverTimestamp()
      });
      // 새 글 알림용 핑 — 본문은 절대 저장하지 않고 누가·누구에게·언제만 남깁니다.
      // 규칙이 아직 게시되지 않았어도 메시지 전송은 그대로 성공해야 하므로 따로 처리합니다.
      try {
        const { setDoc, doc } = state.fb.fsMod;
        await setDoc(
          doc(state.db, "office_meta", "ping"),
          {
            sender: sender,
            mentions: mentions,
            updatedAt: serverTimestamp(),
            clientUpdatedAt: new Date().toISOString()
          },
          { merge: true }
        );
      } catch (pingErr) {
        console.warn("핑 기록을 남기지 못했습니다:", pingErr);
      }
      el.msgInput.value = "";
      el.msgInput.focus();
      el.messages.scrollTop = el.messages.scrollHeight;
    } catch (err) {
      console.error(err);
      if (err && err.code === "permission-denied") {
        toast("보낼 수 없습니다: Firestore 보안 규칙을 확인해 주세요.");
      } else {
        toast("메시지를 보내지 못했습니다. 잠시 후 다시 시도해 주세요.");
      }
    } finally {
      el.sendBtn.disabled = false;
    }
  }

  async function deleteMessage(msg, text) {
    if (!state.db) return;
    const preview = text.length > 60 ? text.slice(0, 60) + "…" : text;
    if (!window.confirm("이 메시지를 삭제할까요?\n\n\"" + preview + "\"")) return;
    const { deleteDoc, doc } = state.fb.fsMod;
    try {
      await deleteDoc(doc(state.db, "office_messages", msg.id));
      toast("메시지를 삭제했습니다.");
    } catch (err) {
      console.error(err);
      toast("삭제하지 못했습니다.");
    }
  }

  function senderSelectValue() {
    const v = el.senderSelect.value;
    return SENDERS.indexOf(v) >= 0 ? v : "수정";
  }

  /* ── 작업 보드 렌더 ─────────────────────────────────────── */
  function taskCounts() {
    const counts = { todo: 0, doing: 0, done: 0 };
    state.tasks.forEach((t) => {
      if (counts[t.status] === undefined) counts[t.status] = 0;
      counts[t.status] += 1;
    });
    return counts;
  }

  function updateCounts() {
    const counts = taskCounts();
    el.statusFilters.querySelectorAll(".fcount").forEach((node) => {
      const key = node.dataset.count;
      const n = counts[key] || 0;
      node.textContent = n ? String(n) : "";
    });
  }

  function renderTasks() {
    updateCounts();
    const box = el.tasks;
    box.textContent = "";

    if (!state.tasksLoaded) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = state.user ? "작업을 불러오는 중…" : "로그인하면 작업이 표시됩니다.";
      box.appendChild(empty);
      return;
    }

    const filtered = state.tasks.filter((t) => {
      const okStatus = state.statusFilter === "all" || t.status === state.statusFilter;
      const okAssignee = state.assigneeFilter === "all" || assigneeKey(t.assignee) === state.assigneeFilter;
      return okStatus && okAssignee;
    });

    el.taskStatus.textContent = filtered.length + "개";

    if (!filtered.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      const big = document.createElement("span");
      big.className = "big";
      big.textContent = "📋";
      empty.appendChild(big);
      empty.appendChild(document.createTextNode(
        state.tasks.length ? "이 조건에 맞는 작업이 없어요." : "아직 작업이 없어요. 위에서 첫 작업을 추가해 보세요."
      ));
      box.appendChild(empty);
      return;
    }

    const order = { doing: 0, todo: 1, done: 2 };
    filtered.sort((a, b) => {
      const oa = order[a.status] === undefined ? 3 : order[a.status];
      const ob = order[b.status] === undefined ? 3 : order[b.status];
      if (oa !== ob) return oa - ob;
      const ta = a.updatedAt && a.updatedAt.toDate ? a.updatedAt.toDate().getTime() : 0;
      const tb = b.updatedAt && b.updatedAt.toDate ? b.updatedAt.toDate().getTime() : 0;
      return tb - ta;
    });

    filtered.forEach((task) => {
      box.appendChild(buildTaskRow(task));
    });
  }

  function buildTaskRow(task) {
    const status = STATUS_LABEL[task.status] ? task.status : "todo";
    const assignee = assigneeKey(task.assignee);

    const row = document.createElement("div");
    row.className = "task" + (status === "done" ? " done" : "");

    const check = document.createElement("button");
    check.type = "button";
    check.className = "task-check";
    check.setAttribute("aria-label", status === "done" ? "완료 취소" : "완료로 표시");
    check.textContent = status === "done" ? "✓" : "";
    check.addEventListener("click", () => {
      updateTask(task, { status: status === "done" ? "todo" : "done" });
    });

    const main = document.createElement("div");
    main.className = "task-main";

    const title = document.createElement("div");
    title.className = "task-title";
    title.textContent = task.title || "(제목 없음)";
    main.appendChild(title);

    const meta = document.createElement("div");
    meta.className = "task-meta";
    const tagA = document.createElement("span");
    tagA.className = "tag assignee-" + assignee;
    tagA.textContent = assignee;
    const tagS = document.createElement("span");
    tagS.className = "tag status-" + status;
    tagS.textContent = STATUS_LABEL[status];
    meta.appendChild(tagA);
    meta.appendChild(tagS);
    const when = timeLabel(task.updatedAt || task.createdAt);
    if (when) {
      const t = document.createElement("span");
      t.textContent = when;
      meta.appendChild(t);
    }
    main.appendChild(meta);

    if (task.note) {
      const note = document.createElement("div");
      note.className = "task-note";
      note.textContent = task.note;
      main.appendChild(note);
    }

    if (state.openNoteId === task.id) {
      const editor = document.createElement("div");
      editor.className = "note-editor";
      const area = document.createElement("textarea");
      area.value = task.note || "";
      area.placeholder = "메모를 남겨 보세요";
      area.maxLength = 1000;
      const saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "btn primary small";
      saveBtn.textContent = "저장";
      saveBtn.addEventListener("click", async () => {
        await updateTask(task, { note: area.value.trim() });
        state.openNoteId = null;
      });
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn ghost small";
      cancelBtn.textContent = "취소";
      cancelBtn.addEventListener("click", () => {
        state.openNoteId = null;
        renderTasks();
      });
      editor.appendChild(area);
      editor.appendChild(saveBtn);
      editor.appendChild(cancelBtn);
      main.appendChild(editor);
    }

    const actions = document.createElement("div");
    actions.className = "task-actions";

    const next = document.createElement("button");
    next.type = "button";
    next.className = "mini-btn status-next " + (STATUS_NEXT[status] || "doing");
    next.textContent = status === "todo" ? "시작" : status === "doing" ? "완료" : "되돌리기";
    next.addEventListener("click", () => updateTask(task, { status: STATUS_NEXT[status] || "doing" }));

    const noteBtn = document.createElement("button");
    noteBtn.type = "button";
    noteBtn.className = "mini-btn";
    noteBtn.textContent = task.note ? "메모" : "＋메모";
    noteBtn.addEventListener("click", () => {
      state.openNoteId = state.openNoteId === task.id ? null : task.id;
      renderTasks();
      if (state.openNoteId) {
        const area = el.tasks.querySelector(".note-editor textarea");
        if (area) area.focus();
      }
    });

    const del = document.createElement("button");
    del.type = "button";
    del.className = "mini-btn del";
    del.title = "작업 삭제";
    del.setAttribute("aria-label", "작업 삭제");
    del.textContent = "✕";
    del.addEventListener("click", () => deleteTask(task));

    actions.appendChild(next);
    actions.appendChild(noteBtn);
    actions.appendChild(del);

    row.appendChild(check);
    row.appendChild(main);
    row.appendChild(actions);
    return row;
  }

  async function updateTask(task, patch) {
    if (!state.db) return;
    const { doc, updateDoc, serverTimestamp } = state.fb.fsMod;
    try {
      const data = Object.assign({}, patch, { updatedAt: serverTimestamp() });
      await updateDoc(doc(state.db, "office_tasks", task.id), data);
    } catch (err) {
      console.error(err);
      toast("작업을 수정하지 못했습니다.");
    }
  }

  async function addTask(event) {
    event.preventDefault();
    const title = el.taskTitle.value.trim();
    if (!title) { el.taskTitle.focus(); return; }
    if (!state.db || !state.user) { toast("로그인 후 이용할 수 있습니다."); return; }
    const { addDoc, collection, serverTimestamp } = state.fb.fsMod;
    try {
      await addDoc(collection(state.db, "office_tasks"), {
        title: title,
        assignee: el.taskAssignee.value,
        status: "todo",
        note: "",
        uid: state.user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      el.taskTitle.value = "";
      el.taskTitle.focus();
      toast("작업을 추가했습니다.");
    } catch (err) {
      console.error(err);
      if (err && err.code === "permission-denied") {
        toast("추가할 수 없습니다: Firestore 보안 규칙을 확인해 주세요.");
      } else {
        toast("작업을 추가하지 못했습니다.");
      }
    }
  }

  async function deleteTask(task) {
    if (!task) return;
    if (!window.confirm("이 작업을 삭제할까요?\n\n\"" + (task.title || "") + "\"")) return;
    const { deleteDoc, doc } = state.fb.fsMod;
    try {
      await deleteDoc(doc(state.db, "office_tasks", task.id));
      toast("작업을 삭제했습니다.");
    } catch (err) {
      console.error(err);
      toast("삭제하지 못했습니다.");
    }
  }

  /* ── 인증 화면 ─────────────────────────────────────────── */
  function setAuthMode(mode) {
    state.authMode = mode;
    el.authError.hidden = true;
    if (mode === "signup") {
      el.authSub.textContent = "새 계정을 만들면 바로 들어올 수 있어요.";
      el.authSubmitBtn.textContent = "계정 만들기";
      el.authSwitchText.textContent = "이미 계정이 있나요?";
      el.authSwitchBtn.textContent = "로그인";
      el.passwordInput.autocomplete = "new-password";
    } else {
      el.authSub.textContent = "이메일과 비밀번호로 들어와 주세요.";
      el.authSubmitBtn.textContent = "로그인";
      el.authSwitchText.textContent = "계정이 없나요?";
      el.authSwitchBtn.textContent = "계정 만들기";
      el.passwordInput.autocomplete = "current-password";
    }
  }

  function authErrorMessage(err) {
    const code = (err && err.code) || "";
    switch (code) {
      case "auth/invalid-email": return "이메일 형식이 올바르지 않습니다.";
      case "auth/missing-password": return "비밀번호를 입력해 주세요.";
      case "auth/user-not-found": return "등록되지 않은 이메일입니다. 계정을 먼저 만들어 주세요.";
      case "auth/wrong-password":
      case "auth/invalid-credential":
        return "이메일 또는 비밀번호가 맞지 않습니다.";
      case "auth/email-already-in-use": return "이미 사용 중인 이메일입니다. 로그인해 주세요.";
      case "auth/weak-password": return "비밀번호는 6자 이상으로 만들어 주세요.";
      case "auth/too-many-requests": return "시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.";
      case "auth/operation-not-allowed":
        return "이메일/비밀번호 로그인이 꺼져 있습니다.\nFirebase 콘솔 → Authentication → Sign-in method에서 사용 설정해 주세요.";
      case "auth/network-request-failed": return "네트워크 오류입니다. 인터넷 연결을 확인해 주세요.";
      case "auth/unauthorized-domain":
        return "이 주소가 승인되지 않았습니다.\nFirebase 콘솔 → Authentication → Settings → 승인된 도메인에 현재 주소를 추가해 주세요.";
      default: return "로그인하지 못했습니다: " + (err && err.message ? err.message : "알 수 없는 오류");
    }
  }

  async function submitAuth(event) {
    event.preventDefault();
    if (!state.auth) { toast("Firebase 연결을 먼저 설정해 주세요."); return; }
    const email = el.emailInput.value.trim();
    const password = el.passwordInput.value;
    if (!email || !password) {
      el.authError.hidden = false;
      el.authError.textContent = "이메일과 비밀번호를 모두 입력해 주세요.";
      return;
    }
    const authMod = state.fb.authMod;
    el.authError.hidden = true;
    el.authSubmitBtn.disabled = true;
    const original = el.authSubmitBtn.textContent;
    el.authSubmitBtn.textContent = state.authMode === "signup" ? "만드는 중…" : "로그인 중…";

    try {
      if (state.authMode === "signup") {
        await authMod.createUserWithEmailAndPassword(state.auth, email, password);
      } else {
        await authMod.signInWithEmailAndPassword(state.auth, email, password);
      }
      el.passwordInput.value = "";
    } catch (err) {
      console.error(err);
      el.authError.hidden = false;
      el.authError.textContent = authErrorMessage(err);
    } finally {
      el.authSubmitBtn.disabled = false;
      el.authSubmitBtn.textContent = state.authMode === "signup" ? "계정 만들기" : "로그인";
      if (!state.user) el.authSubmitBtn.textContent = state.authMode === "signup" ? "계정 만들기" : "로그인";
      else el.authSubmitBtn.textContent = original;
    }
  }

  async function logout() {
    if (!state.auth) return;
    try {
      await state.fb.authMod.signOut(state.auth);
      toast("로그아웃했습니다.");
      closeModal();
    } catch (err) {
      console.error(err);
      toast("로그아웃하지 못했습니다.");
    }
  }

  /* ── 설정 모달 ─────────────────────────────────────────── */
  function openModal() {
    updateSettingsModal();
    el.settingsModal.hidden = false;
  }

  function closeModal() {
    el.settingsModal.hidden = true;
    el.configEditError.hidden = true;
  }

  function updateSettingsModal() {
    el.settingsConn.textContent = state.config ? maskProject(state.config) : "연결되지 않음";
    el.settingsUser.textContent = state.user && state.user.email ? state.user.email : "로그인하지 않음";
    el.configEdit.value = state.config ? JSON.stringify(state.config, null, 2) : "";
    el.rulesPreview.textContent = RULES_TEXT;
    setConnBadge(!!state.user, false);
  }

  async function copyRules() {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(RULES_TEXT);
      } else {
        const ta = document.createElement("textarea");
        ta.value = RULES_TEXT;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      el.copyRulesBtn.textContent = "복사되었습니다 ✓";
      toast("보안 규칙을 복사했습니다. Firebase 콘솔 → Firestore → 규칙에 붙여넣으세요.");
      setTimeout(() => { el.copyRulesBtn.textContent = "보안 규칙 복사"; }, 2200);
    } catch (err) {
      toast("복사하지 못했습니다. 미리보기 코드를 직접 선택해 복사해 주세요.");
    }
  }

  async function saveConfigFromModal() {
    el.configEditError.hidden = true;
    let parsed;
    try {
      parsed = parseFirebaseConfig(el.configEdit.value);
    } catch (err) {
      el.configEditError.hidden = false;
      el.configEditError.textContent = err.message;
      return;
    }
    const changed =
      !state.config || JSON.stringify(parsed) !== JSON.stringify(state.config);
    if (!changed) { toast("이미 같은 연결 정보를 쓰고 있습니다."); closeModal(); return; }
    writeConfig(parsed);
    toast("연결 정보를 저장했습니다. 다시 연결합니다.");
    closeModal();
    if (state.user) { try { await state.fb.authMod.signOut(state.auth); } catch (e) {} }
    if (state.unsubMessages) { try { state.unsubMessages(); } catch (e) {} state.unsubMessages = null; }
    if (state.unsubTasks) { try { state.unsubTasks(); } catch (e) {} state.unsubTasks = null; }
    try {
      await state.fb.appMod.deleteApp(state.fb.appMod.getApp());
    } catch (e) { /* noop */ }
    state.auth = null;
    state.db = null;
    state.fb = null;
    state.user = null;
    await initFirebase(parsed);
  }

  function resetConfig() {
    if (!window.confirm("이 브라우저에 저장된 Firebase 연결 정보를 지울까요?\n(서버에 저장된 채팅·작업은 그대로 남습니다)")) return;
    clearConfig();
    closeModal();
    state.config = null;
    if (state.auth) { try { state.fb.authMod.signOut(state.auth); } catch (e) {} }
    state.auth = null;
    state.db = null;
    state.fb = null;
    state.user = null;
    stopRealtime();
    show("setup");
    el.configInput.value = "";
    toast("연결 정보를 지웠습니다.");
  }

  /* ── 이벤트 연결 ───────────────────────────────────────── */
  function sendTab(name) {
    document.querySelectorAll(".tab").forEach((t) => {
      const on = t.dataset.tab === name;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", on ? "true" : "false");
    });
    document.querySelectorAll(".pane").forEach((p) => {
      p.classList.toggle("active", p.id === (name === "chat" ? "paneChat" : "paneTasks"));
    });
  }

  function bindEvents() {
    // 설정 저장 (첫 화면)
    el.saveConfigBtn.addEventListener("click", async () => {
      el.configError.hidden = true;
      let parsed;
      try {
        parsed = parseFirebaseConfig(el.configInput.value);
      } catch (err) {
        el.configError.hidden = false;
        el.configError.textContent = err.message;
        return;
      }
      if (!writeConfig(parsed)) {
        el.configError.hidden = false;
        el.configError.textContent = "이 브라우저에 연결 정보를 저장하지 못했습니다. (시크릿 모드에서는 저장이 제한될 수 있어요)";
        return;
      }
      el.saveConfigBtn.disabled = true;
      el.saveConfigBtn.textContent = "연결하는 중…";
      await initFirebase(parsed);
      el.saveConfigBtn.disabled = false;
      el.saveConfigBtn.textContent = "저장하고 시작하기";
    });

    el.configInput.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") el.saveConfigBtn.click();
    });

    // 로그인
    el.authForm.addEventListener("submit", submitAuth);
    el.authSwitchBtn.addEventListener("click", () => {
      setAuthMode(state.authMode === "login" ? "signup" : "login");
      el.passwordInput.focus();
    });
    el.authBackBtn.addEventListener("click", () => {
      clearConfig();
      state.config = null;
      if (state.auth) { try { state.fb.authMod.signOut(state.auth); } catch (e) {} }
      state.auth = null;
      state.db = null;
      state.fb = null;
      state.user = null;
      stopRealtime();
      show("setup");
    });

    // 헤더
    el.btnSettings.addEventListener("click", openModal);
    el.btnLogout.addEventListener("click", logout);
    el.btnLogout2.addEventListener("click", logout);

    // 탭
    document.querySelectorAll(".tab").forEach((t) => {
      t.addEventListener("click", () => sendTab(t.dataset.tab));
    });

    // 채팅
    el.sendBtn.addEventListener("click", sendMessage);
    el.msgInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        sendMessage();
      }
    });
    el.mentionChips.addEventListener("click", (e) => {
      const btn = e.target.closest(".chip");
      if (!btn) return;
      const mention = btn.dataset.mention;
      const input = el.msgInput;
      const start = input.selectionStart === null ? input.value.length : input.selectionStart;
      const before = input.value.slice(0, start);
      const after = input.value.slice(start);
      const glue = before && !/\s$/.test(before) ? " " : "";
      input.value = before + glue + mention + " " + after;
      const caret = (before + glue + mention + " ").length;
      input.focus();
      input.setSelectionRange(caret, caret);
    });
    el.senderSelect.addEventListener("change", () => {
      try { localStorage.setItem(SENDER_KEY, el.senderSelect.value); } catch (e) {}
    });

    // 작업
    el.taskForm.addEventListener("submit", addTask);
    el.statusFilters.addEventListener("click", (e) => {
      const btn = e.target.closest(".fchip");
      if (!btn) return;
      state.statusFilter = btn.dataset.status;
      el.statusFilters.querySelectorAll(".fchip").forEach((b) => b.classList.toggle("active", b === btn));
      renderTasks();
    });
    el.assigneeFilter.addEventListener("change", () => {
      state.assigneeFilter = el.assigneeFilter.value;
      renderTasks();
    });

    // 설정 모달
    el.settingsModal.querySelectorAll("[data-close-modal]").forEach((node) => {
      node.addEventListener("click", closeModal);
    });
    el.copyRulesBtn.addEventListener("click", copyRules);
    el.saveConfigBtn2.addEventListener("click", saveConfigFromModal);
    el.resetConfigBtn.addEventListener("click", resetConfig);

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !el.settingsModal.hidden) closeModal();
    });
  }

  /* ── 시작 ───────────────────────────────────────────────── */
  function boot() {
    bindEvents();
    setAuthMode("login");
    el.rulesPreview.textContent = RULES_TEXT;

    const savedSender = (function () {
      try { return localStorage.getItem(SENDER_KEY); } catch (e) { return null; }
    })();
    if (savedSender && SENDERS.indexOf(savedSender) >= 0) el.senderSelect.value = savedSender;

    const config = readConfig();
    if (!config) {
      show("setup");
      setConnBadge(false, false);
      return;
    }
    initFirebase(config);
  }

  // 파서를 테스트/검증에서 쓸 수 있게 노출 (사이트 동작에는 영향 없음)
  window.PickleOffice = { parseFirebaseConfig: parseFirebaseConfig, rules: RULES_TEXT };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
