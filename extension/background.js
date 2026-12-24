const ALARM_NAME = "lms-auto-sync";
const OFFSCREEN_URL = "offscreen.html";

const DEFAULT_SETTINGS = {
  enabled: true,
  intervalMinutes: 5,
  lmsOrigin: "https://lms.hs.ac.kr",
  lmsPath: "/lms/myLecture/doTodoList.dunet",
  apiUrl: "https://lmshelper.ilsanworker-882.workers.dev/api/sync",
  token: ""
};

let syncing = false;
let creatingOffscreen = null;

async function getSettings() {
  const stored = await chrome.storage.local.get(["settings"]);
  return { ...DEFAULT_SETTINGS, ...(stored.settings || {}) };
}

async function saveState(patch) {
  const current = await chrome.storage.local.get(["state"]);
  const next = { ...(current.state || {}), ...patch };
  await chrome.storage.local.set({ state: next });
  return next;
}

async function scheduleAlarm() {
  const settings = await getSettings();
  await chrome.alarms.clear(ALARM_NAME);
  if (!settings.enabled) return;

  const periodInMinutes = Math.max(1, Number(settings.intervalMinutes) || 5);
  chrome.alarms.create(ALARM_NAME, {
    delayInMinutes: periodInMinutes,
    periodInMinutes
  });
}

async function ensureOffscreenDocument() {
  const existing = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)]
  });
  if (existing.length > 0) return;

  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: ["DOM_PARSER"],
      justification: "Parse Hanshin LMS HTML response in the background service worker."
    }).finally(() => {
      creatingOffscreen = null;
    });
  }
  await creatingOffscreen;
}

async function parseHtml(html) {
  await ensureOffscreenDocument();
  return chrome.runtime.sendMessage({ type: "PARSE_LMS_HTML", html });
}

async function syncNow(trigger = "alarm") {
  if (syncing) {
    return { ok: false, error: "이미 동기화 중입니다." };
  }

  const settings = await getSettings();
  if (!settings.apiUrl || !settings.token) {
    const state = await saveState({
      status: "error",
      message: "팝업의 'API / 토큰 설정'에서 Collector Token을 입력해 주세요.",
      needsLogin: false,
      lastAttemptAt: new Date().toISOString()
    });
    return { ok: false, state };
  }

  syncing = true;
  await saveState({ status: "syncing", message: "LMS 확인 중…", lastAttemptAt: new Date().toISOString() });

  try {
    const lmsUrl = new URL(settings.lmsPath, settings.lmsOrigin).toString();
    const lmsRes = await fetch(lmsUrl, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8"
      },
      body: new URLSearchParams({ to_do_type: "proceedable" })
    });

    if (!lmsRes.ok) {
      throw new Error(`LMS 응답 오류 (${lmsRes.status})`);
    }

    const html = await lmsRes.text();
    const parsed = await parseHtml(html);
    if (!parsed?.ok) {
      throw new Error(parsed?.error || "HTML 파싱 실패");
    }
    if (parsed.looksLikeLogin) {
      const state = await saveState({
        status: "login_required",
        message: "LMS 로그인이 필요합니다.",
        needsLogin: true,
        lastAttemptAt: new Date().toISOString()
      });
      return { ok: false, state };
    }

    const syncRes = await fetch(settings.apiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${settings.token}`
      },
      body: JSON.stringify({ items: parsed.items })
    });

    if (!syncRes.ok) {
      throw new Error(`Worker 전송 실패 (${syncRes.status})`);
    }

    const data = await syncRes.json();
    const now = new Date().toISOString();
    const state = await saveState({
      status: "ok",
      message: `${data.received ?? parsed.items.length}개 항목 동기화 완료`,
      lastSyncAt: data.synced_at || now,
      lastAttemptAt: now,
      lastCount: data.received ?? parsed.items.length,
      lastTrigger: trigger,
      needsLogin: false
    });
    return { ok: true, state };
  } catch (err) {
    const state = await saveState({
      status: "error",
      message: err?.message || "동기화 실패",
      needsLogin: false,
      lastAttemptAt: new Date().toISOString()
    });
    return { ok: false, state };
  } finally {
    syncing = false;
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const settings = await getSettings();
  await chrome.storage.local.set({ settings });
  await scheduleAlarm();
  if (settings.enabled && settings.token) syncNow("install");
});

chrome.runtime.onStartup.addListener(async () => {
  const settings = await getSettings();
  await scheduleAlarm();
  if (settings.enabled && settings.token) syncNow("startup");
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    syncNow("alarm");
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "SYNC_NOW") {
    syncNow("manual").then(sendResponse);
    return true;
  }
  if (message?.type === "UPDATE_SETTINGS") {
    (async () => {
      const current = await getSettings();
      const next = { ...current, ...(message.settings || {}) };
      next.intervalMinutes = Math.max(1, Number(next.intervalMinutes) || 5);
      await chrome.storage.local.set({ settings: next });
      await scheduleAlarm();
      sendResponse({ ok: true, settings: next });
    })();
    return true;
  }
  if (message?.type === "GET_STATUS") {
    (async () => {
      const settings = await getSettings();
      const stored = await chrome.storage.local.get(["state"]);
      sendResponse({ settings, state: stored.state || {} });
    })();
    return true;
  }
});
