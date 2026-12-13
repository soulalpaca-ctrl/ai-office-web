/* AI 비서실 대시보드 — 로그인 게이트, 피드, 2단계 입력, 25/60초 폴링. */

(function () {
  "use strict";

  var cfg = window.AI_OFFICE_CONFIG || {};
  var RELAY_URL = String(cfg.RELAY_URL || "").replace(/\/+$/, "");
  var CLIENT_ID = String(cfg.GOOGLE_CLIENT_ID || "");

  var SESSION_KEY = "ai-office:session";
  var MAX_CHARS = 280;
  var TURN_CHOICES = [1, 2, 4, 6, 8];
  var POLL_ACTIVE = 25000;
  var POLL_IDLE = 60000;
  var ACTIVE_WINDOW = 5 * 60 * 1000;

  var els = {};
  var state = {
    session: null,
    items: [],
    timer: null,
    lastActivity: 0,
    turnChoice: 4,
    agent: "muse",
    gsiReady: false,
    online: null
  };

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtTime(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
  }

  function ApiError(message, status) {
    this.name = "ApiError";
    this.message = message || "요청을 처리하지 못했어요.";
    this.status = status || 0;
  }
  ApiError.prototype = Object.create(Error.prototype);

  // ---------- 세션 ----------

  function loadSession() {
    try {
      var raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.token) return null;
      return parsed;
    } catch (err) {
      return null;
    }
  }

  function saveSession(data) {
    state.session = {
      token: data.session_token,
      email: data.email,
      expiresAt: data.expires_at ? new Date(data.expires_at).getTime() : 0
    };
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(state.session));
    } catch (err) {
      /* 사파리 프라이빗 모드 등 — 메모리에만 둔다 */
    }
  }

  function clearSession() {
    state.session = null;
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch (err) {
      /* ignore */
    }
  }

  function sessionValid() {
    if (!state.session) return false;
    if (state.session.expiresAt && state.session.expiresAt < Date.now()) return false;
    return true;
  }

  // ---------- API ----------

  function api(path, options) {
    options = options || {};
    if (!RELAY_URL) return Promise.reject(new ApiError("릴레이 주소가 설정되지 않았어요."));
    var headers = {};
    if (options.body) headers["Content-Type"] = "application/json";
    if (state.session) headers.Authorization = "Bearer " + state.session.token;
    return fetch(RELAY_URL + path, {
      method: options.method || "GET",
      headers: headers,
      body: options.body ? JSON.stringify(options.body) : undefined
    }).then(function (res) {
      return res
        .json()
        .catch(function () {
          return null;
        })
        .then(function (data) {
          if (res.status === 401) {
            handleUnauthorized((data && data.message) || "로그인이 만료됐어요.");
            throw new ApiError((data && data.message) || "로그인이 만료됐어요.", 401);
          }
          if (!res.ok || (data && data.ok === false)) {
            throw new ApiError(
              (data && data.message) || "요청을 처리하지 못했어요. (" + res.status + ")",
              res.status
            );
          }
          return data;
        });
    });
  }

  function handleUnauthorized(message) {
    stopPolling();
    clearSession();
    showLogin(message || "로그인이 만료됐어요. 다시 로그인해 주세요.");
  }

  // ---------- 화면 전환 ----------

  function showLogin(note) {
    els.appView.classList.add("hidden");
    els.loginView.classList.remove("hidden");
    els.loginNote.textContent = note || "";
    setOnline(false);
  }

  function showApp() {
    els.loginView.classList.add("hidden");
    els.appView.classList.remove("hidden");
    els.meEmail.textContent = state.session ? state.session.email : "";
    refresh();
    schedulePoll();
  }

  function setOnline(ok) {
    if (state.online === ok) return;
    state.online = ok;
    els.connDot.classList.toggle("ok", ok === true);
    els.connDot.classList.toggle("bad", ok === false);
  }

  // ---------- 피드 ----------

  function refresh(silent) {
    if (!sessionValid()) {
      handleUnauthorized();
      return Promise.resolve();
    }
    return api("/api/agent-chat/feed?limit=100")
      .then(function (data) {
        state.items = data.items || [];
        render();
        setOnline(true);
      })
      .catch(function (err) {
        if (err && err.status === 401) return;
        setOnline(false);
        if (!silent) showToast(err.message || "피드를 불러오지 못했어요.", true);
      });
  }

  function speakerOf(item) {
    if (item.turn_index === 0) return { name: "지시", cls: "note", initial: "지" };
    if (item.source === "pickle") return { name: "피클", cls: "pickle", initial: "피" };
    if (item.source === "agent-room") return { name: "메타 뮤즈", cls: "muse", initial: "뮤" };
    if (item.source && item.source.indexOf("web") === 0) {
      var who = item.source.split(":")[2] || "muse";
      return who === "pickle"
        ? { name: "피클", cls: "pickle", initial: "피" }
        : { name: "메타 뮤즈", cls: "muse", initial: "뮤" };
    }
    return { name: "AI", cls: "muse", initial: "AI" };
  }

  function statusChip(item) {
    if (item.status === "pending") return '<span class="status pending">대기</span>';
    return '<span class="status done">완료</span>';
  }

  function turnPill(item) {
    if (!item.meeting_id || !item.max_turns || item.max_turns < 2) return "";
    var index = item.turn_index || 0;
    if (index < 1) return "";
    return '<span class="turn-pill">회의 ' + index + "/" + item.max_turns + "</span>";
  }

  function bodyHtml(item) {
    if (item.turn_index === 0) {
      return '<div class="card-body">' + escapeHtml(item.message) + "</div>";
    }
    if (item.reply) {
      var text = escapeHtml(item.reply);
      var long = (item.reply || "").length > 260;
      return (
        '<div class="card-body reply' + (long ? " clamp" : "") + '">' +
        text +
        "</div>" +
        (long ? '<button type="button" class="more-btn" data-more="1">전체 보기</button>' : "")
      );
    }
    if (item.status === "pending") {
      var label =
        item.source === "pickle"
          ? "피클 답변을 기다리는 중"
          : "답변을 준비하는 중";
      return (
        '<div class="waiting"><span class="typing"><i></i><i></i><i></i></span>' +
        escapeHtml(label) +
        "</div>"
      );
    }
    return '<div class="card-body">' + escapeHtml(item.message) + "</div>";
  }

  function renderItem(item) {
    var who = speakerOf(item);
    var header =
      '<div class="card-head">' +
      '<span class="avatar ' + who.cls + '">' + escapeHtml(who.initial) + "</span>" +
      '<span class="who ' + who.cls + '">' + escapeHtml(who.name) + "</span>" +
      turnPill(item) +
      statusChip(item) +
      '<span class="time">' + escapeHtml(fmtTime(item.created_at)) + "</span>" +
      "</div>";

    var quote = "";
    if (item.turn_index === 0) {
      return '<article class="card note">' + header + bodyHtml(item) + "</article>";
    }
    if (!item.meeting_id) {
      quote = '<div class="quote">' + escapeHtml(item.message) + "</div>";
    }
    var topicLine =
      item.topic && item.turn_index !== 0 && item.status !== "pending"
        ? ""
        : item.topic
        ? '<p class="banner-topic" style="font-size:12.5px;margin:0 0 8px;color:#8a7d78;">' +
          escapeHtml(item.topic) +
          "</p>"
        : "";

    return (
      '<article class="card ' + who.cls + '">' + header + topicLine + quote + bodyHtml(item) + "</article>"
    );
  }

  function render() {
    els.feed.innerHTML = state.items.map(renderItem).join("");
    els.empty.classList.toggle("hidden", state.items.length > 0);
    renderBanner();
    renderReplyBar();
    window.requestAnimationFrame(function () {
      var nearBottom =
        window.innerHeight + window.scrollY >= document.body.scrollHeight - 240;
      if (nearBottom) window.scrollTo(0, document.body.scrollHeight);
    });
  }

  function renderBanner() {
    var items = state.items;
    var latestMeeting = null;
    for (var i = items.length - 1; i >= 0; i -= 1) {
      if (items[i].meeting_id && items[i].max_turns > 1) {
        latestMeeting = items[i];
        break;
      }
    }
    if (!latestMeeting) {
      els.meetingBanner.classList.add("hidden");
      return;
    }
    var pending = null;
    for (var j = items.length - 1; j >= 0; j -= 1) {
      if (items[j].meeting_id === latestMeeting.meeting_id && items[j].status === "pending") {
        pending = items[j];
        break;
      }
    }
    var current = pending ? pending.turn_index : latestMeeting.turn_index;
    var max = latestMeeting.max_turns;
    var finished = !pending && latestMeeting.turns_left === 0;

    var dots = "";
    for (var k = 1; k <= max; k += 1) {
      var cls = finished ? "done" : k < current ? "done" : k === current ? "now" : "";
      dots += '<span class="' + cls + '"></span>';
    }
    var hint = finished
      ? "회의가 끝났어요. 결과를 확인하고 다음 지시를 남겨 주세요."
      : pending && pending.source === "pickle"
      ? "피클 차례예요. 아래 입력창에 답을 적어 주세요."
      : "메타 뮤즈가 답하는 중이에요.";

    els.meetingBanner.innerHTML =
      '<div class="banner-top"><span class="banner-title">' +
      (finished ? "회의 종료" : "회의 진행 중") +
      '</span><span class="banner-turns">' +
      current +
      "/" +
      max +
      "턴</span></div>" +
      '<p class="banner-topic">' +
      escapeHtml(latestMeeting.topic || "주제 없음") +
      "</p>" +
      '<p class="banner-hint">' +
      escapeHtml(hint) +
      "</p>" +
      '<div class="dots">' +
      dots +
      "</div>";
    els.meetingBanner.classList.remove("hidden");
  }

  function pendingPickle() {
    for (var i = state.items.length - 1; i >= 0; i -= 1) {
      var item = state.items[i];
      if (item.status === "pending" && item.source === "pickle") return item;
    }
    return null;
  }

  function renderReplyBar() {
    var item = pendingPickle();
    if (!item) {
      els.replyBar.classList.add("hidden");
      return;
    }
    els.replyBar.classList.remove("hidden");
    els.replyTopic.textContent = item.topic || "회의 답변";
    els.replyBar.dataset.itemId = item.id;
  }

  // ---------- 토스트 ----------

  var toastTimer = null;
  function showToast(message, isError) {
    els.toast.textContent = message;
    els.toast.classList.toggle("error", !!isError);
    els.toast.classList.add("show");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      els.toast.classList.remove("show");
    }, 2600);
  }

  // ---------- 작성 패널 ----------

  function buildTurnChips() {
    els.turnGrid.innerHTML = TURN_CHOICES.map(function (turns) {
      return (
        '<button type="button" class="turn-chip' +
        (turns === state.turnChoice ? " active" : "") +
        '" data-turn="' +
        turns +
        '"><strong>' +
        (turns === 1 ? "1" : String(turns)) +
        "</strong><span>" +
        (turns === 1 ? "단발" : turns + "턴") +
        "</span></button>"
      );
    }).join("");
  }

  function openComposer() {
    els.composePanel.classList.remove("hidden");
    els.composeStep1.classList.remove("hidden");
    els.composeStep2.classList.add("hidden");
    els.composeOpen.setAttribute("aria-expanded", "true");
    buildTurnChips();
    scrollToComposer();
  }

  function scrollToComposer() {
    window.requestAnimationFrame(function () {
      window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
    });
  }

  function closeComposer() {
    els.composePanel.classList.add("hidden");
    els.composeOpen.setAttribute("aria-expanded", "false");
  }

  function chooseTurns(turns) {
    state.turnChoice = turns;
    els.composeStep1.classList.add("hidden");
    els.composeStep2.classList.remove("hidden");
    els.turnBadgeSmall.textContent = turns === 1 ? "단발 질문" : turns + "턴 회의";
    els.composeInput.value = "";
    updateCounter();
    els.composeInput.focus();
    scrollToComposer();
  }

  function updateCounter() {
    els.charCount.textContent = String(els.composeInput.value.length);
  }

  function sendDirective() {
    var text = els.composeInput.value.trim();
    if (!text) {
      showToast("지시를 먼저 적어 주세요.", true);
      els.composeInput.focus();
      return;
    }
    if (text.length > MAX_CHARS) {
      showToast("280자까지만 보낼 수 있어요.", true);
      return;
    }
    els.composeSend.disabled = true;
    api("/api/muse-chat/send", {
      method: "POST",
      body: {
        message: text,
        meeting_turns: state.turnChoice,
        agent: state.agent,
        source: "web:agent-room:" + state.agent
      }
    })
      .then(function (data) {
        state.lastActivity = Date.now();
        var meet = data.meeting;
        showToast(
          meet
            ? "전달했어요 · " + meet.max_turns + "턴 회의를 시작했어요"
            : "전달했어요 · 메타 뮤즈가 곧 답해요"
        );
        closeComposer();
        return refresh();
      })
      .catch(function (err) {
        if (err.status !== 401) showToast(err.message, true);
      })
      .then(function () {
        els.composeSend.disabled = false;
      });
  }

  function sendReply() {
    var item = pendingPickle();
    if (!item) return;
    var text = (els.replyInput.value || "").trim();
    if (!text) {
      showToast("답할 내용을 적어 주세요.", true);
      els.replyInput.focus();
      return;
    }
    els.replySend.disabled = true;
    api("/api/muse-chat/reply", { method: "POST", body: { id: item.id, reply: text } })
      .then(function (data) {
        state.lastActivity = Date.now();
        els.replyInput.value = "";
        if (data.finished) {
          showToast("회의가 끝났어요.");
        } else if (data.next_item) {
          showToast("전달했어요 · 다음은 " + (data.next_item.source === "pickle" ? "피클" : "메타 뮤즈") + " 차례예요");
        } else {
          showToast("전달했어요.");
        }
        return refresh();
      })
      .catch(function (err) {
        if (err.status !== 401) showToast(err.message, true);
      })
      .then(function () {
        els.replySend.disabled = false;
      });
  }

  // ---------- 폴링 ----------

  function isActive() {
    if (state.items.some(function (item) {
      return item.status === "pending";
    })) {
      return true;
    }
    return Date.now() - state.lastActivity < ACTIVE_WINDOW;
  }

  function schedulePoll() {
    stopPolling();
    if (!state.session) return;
    var delay = isActive() ? POLL_ACTIVE : POLL_IDLE;
    state.timer = window.setTimeout(function () {
      if (document.hidden) {
        schedulePoll();
        return;
      }
      refresh(true).then(schedulePoll);
    }, delay);
  }

  function stopPolling() {
    if (state.timer) {
      window.clearTimeout(state.timer);
      state.timer = null;
    }
  }

  // ---------- Google 로그인 ----------

  function waitForGsi() {
    return new Promise(function (resolve) {
      var tries = 0;
      (function poll() {
        if (window.google && window.google.accounts && window.google.accounts.id) {
          resolve(true);
          return;
        }
        tries += 1;
        if (tries > 80) {
          resolve(false);
          return;
        }
        window.setTimeout(poll, 250);
      })();
    });
  }

  function initGoogle() {
    if (!CLIENT_ID) {
      showPassphraseForm();
      return;
    }
    if (!(window.google && window.google.accounts && window.google.accounts.id)) {
      els.loginNote.textContent =
        "Google 로그인 스크립트를 불러오지 못했어요. 네트워크를 확인하거나 아래 패스프레이즈를 사용해 주세요.";
      showPassphraseForm();
      return;
    }
    window.google.accounts.id.initialize({
      client_id: CLIENT_ID,
      callback: onCredential,
      auto_select: false,
      cancel_on_tap_outside: true,
      use_fedcm_for_prompt: true
    });
    window.google.accounts.id.renderButton(els.gsiButton, {
      type: "standard",
      theme: "outline",
      size: "large",
      shape: "pill",
      text: "signin_with",
      locale: "ko"
    });
    els.passForm.classList.add("hidden");
    els.gsiButton.classList.remove("hidden");
  }

  function showPassphraseForm() {
    els.gsiButton.classList.add("hidden");
    els.passForm.classList.remove("hidden");
    els.passInput.focus();
  }

  function completeLogin(data) {
    saveSession(data);
    els.loginNote.textContent = "";
    els.passInput.value = "";
    showApp();
  }

  function onCredential(response) {
    if (!response || !response.credential) return;
    els.loginNote.textContent = "확인 중…";
    api("/api/auth/google", { method: "POST", body: { credential: response.credential } })
      .then(completeLogin)
      .catch(function (err) {
        els.loginNote.textContent = err.message || "로그인하지 못했어요.";
      });
  }

  function onPassphraseSubmit(event) {
    event.preventDefault();
    var value = (els.passInput.value || "").trim();
    if (!value) {
      els.loginNote.textContent = "패스프레이즈를 적어 주세요.";
      els.passInput.focus();
      return;
    }
    els.passSubmit.disabled = true;
    els.loginNote.textContent = "확인 중…";
    api("/api/auth/passphrase", { method: "POST", body: { passphrase: value } })
      .then(completeLogin)
      .catch(function (err) {
        els.loginNote.textContent = err.message || "들어가지 못했어요.";
        els.passInput.select();
      })
      .then(function () {
        els.passSubmit.disabled = false;
      });
  }

  // ---------- 이벤트 ----------

  function bindEvents() {
    els.logout.addEventListener("click", function () {
      stopPolling();
      clearSession();
      if (window.google && window.google.accounts && window.google.accounts.id) {
        window.google.accounts.id.disableAutoSelect();
      }
      state.items = [];
      els.feed.innerHTML = "";
      showLogin("로그아웃했어요.");
    });

    els.composeOpen.addEventListener("click", function () {
      if (els.composePanel.classList.contains("hidden")) openComposer();
      else closeComposer();
    });

    els.turnGrid.addEventListener("click", function (event) {
      var chip = event.target.closest("[data-turn]");
      if (!chip) return;
      chooseTurns(Number(chip.getAttribute("data-turn")));
    });

    els.agentToggle.addEventListener("click", function (event) {
      var chip = event.target.closest("[data-agent]");
      if (!chip) return;
      state.agent = chip.getAttribute("data-agent");
      Array.prototype.forEach.call(els.agentToggle.children, function (node) {
        node.classList.toggle("active", node === chip);
      });
    });

    els.composeBack.addEventListener("click", function () {
      els.composeStep2.classList.add("hidden");
      els.composeStep1.classList.remove("hidden");
    });

    els.composeInput.addEventListener("input", updateCounter);
    els.composeInput.addEventListener("keydown", function (event) {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") sendDirective();
    });
    els.composeSend.addEventListener("click", sendDirective);

    els.replySend.addEventListener("click", sendReply);
    els.replyInput.addEventListener("keydown", function (event) {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") sendReply();
    });

    els.passForm.addEventListener("submit", onPassphraseSubmit);

    els.feed.addEventListener("click", function (event) {
      var btn = event.target.closest("[data-more]");
      if (!btn) return;
      var body = btn.parentElement.querySelector(".card-body");
      if (!body) return;
      var clamped = body.classList.toggle("clamp");
      btn.textContent = clamped ? "전체 보기" : "접기";
    });

    document.addEventListener("visibilitychange", function () {
      if (!state.session) return;
      if (document.hidden) {
        stopPolling();
      } else {
        refresh(true);
        schedulePoll();
      }
    });

    window.addEventListener("online", function () {
      if (state.session) refresh(true);
    });
  }

  function cacheElements() {
    els.loginView = $("login-view");
    els.appView = $("app-view");
    els.gsiButton = $("gsi-button");
    els.passForm = $("passphrase-form");
    els.passInput = $("passphrase-input");
    els.passSubmit = $("passphrase-submit");
    els.loginNote = $("login-note");
    els.meEmail = $("me-email");
    els.logout = $("logout");
    els.connDot = $("conn-dot");
    els.meetingBanner = $("meeting-banner");
    els.feed = $("feed");
    els.empty = $("empty");
    els.replyBar = $("pickle-reply");
    els.replyTopic = $("reply-topic");
    els.replyInput = $("reply-input");
    els.replySend = $("reply-send");
    els.composePanel = $("compose-panel");
    els.composeStep1 = $("compose-step1");
    els.composeStep2 = $("compose-step2");
    els.composeOpen = $("compose-open");
    els.composeBack = $("compose-back");
    els.composeSend = $("compose-send");
    els.composeInput = $("compose-input");
    els.charCount = $("char-count");
    els.turnGrid = $("turn-grid");
    els.turnBadgeSmall = $("turn-badge-small");
    els.agentToggle = $("agent-toggle");
    els.toast = $("toast");
  }

  function init() {
    cacheElements();
    bindEvents();
    state.session = loadSession();
    if (!RELAY_URL) {
      els.passForm.classList.add("hidden");
      showLogin("config.js의 RELAY_URL을 채운 뒤 다시 열어 주세요.");
      return;
    }
    if (sessionValid()) {
      showApp();
    } else {
      clearSession();
      showLogin("");
    }
    if (CLIENT_ID) {
      waitForGsi().then(function (ready) {
        state.gsiReady = ready;
        if (ready) {
          initGoogle();
        } else {
          els.loginNote.textContent =
            "Google 로그인 스크립트를 불러오지 못했어요. 패스프레이즈로 들어갈 수 있어요.";
          showPassphraseForm();
        }
      });
    } else {
      // GOOGLE_CLIENT_ID가 비어 있으면 Google 버튼을 숨기고 패스프레이즈 입력을 보여준다.
      showPassphraseForm();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
