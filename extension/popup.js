const $ = (id) => document.getElementById(id);

function formatTime(iso) {
  if (!iso) return "수집 전";
  return new Date(iso).toLocaleString("ko-KR", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

function renderState(state = {}) {
  const badge = $("statusBadge");
  const msg = $("statusMsg");
  const meta = $("statusMeta");
  const loginLink = $("loginLink");

  badge.className = "badge";
  if (state.status === "ok") {
    badge.classList.add("ok");
    badge.textContent = "정상";
  } else if (state.status === "syncing") {
    badge.textContent = "동기화 중";
  } else if (state.status === "login_required") {
    badge.classList.add("warn");
    badge.textContent = "로그인 필요";
  } else if (state.status === "error") {
    badge.classList.add("err");
    badge.textContent = "오류";
  } else {
    badge.textContent = "대기";
  }

  msg.textContent = state.message || "아직 동기화 기록이 없습니다.";
  meta.textContent = `마지막 수집: ${formatTime(state.lastSyncAt)}`;
  loginLink.hidden = !state.needsLogin;
}

function renderSettings(settings = {}) {
  $("enabled").checked = Boolean(settings.enabled);
  $("interval").value = String(settings.intervalMinutes || 5);
  $("apiUrl").value = settings.apiUrl || "";
  $("token").value = settings.token || "";
}

async function refresh() {
  const res = await chrome.runtime.sendMessage({ type: "GET_STATUS" });
  renderSettings(res?.settings);
  renderState(res?.state);
}

async function updateSettings(patch) {
  const res = await chrome.runtime.sendMessage({ type: "UPDATE_SETTINGS", settings: patch });
  if (res?.settings) renderSettings(res.settings);
}

$("enabled").addEventListener("change", (e) => {
  updateSettings({ enabled: e.target.checked });
});

$("interval").addEventListener("change", (e) => {
  updateSettings({ intervalMinutes: Number(e.target.value) });
});

$("saveBtn").addEventListener("click", async () => {
  await updateSettings({
    apiUrl: $("apiUrl").value.trim(),
    token: $("token").value.trim()
  });
  $("statusMsg").textContent = "설정을 저장했습니다.";
});

$("syncBtn").addEventListener("click", async () => {
  $("syncBtn").disabled = true;
  $("statusBadge").className = "badge";
  $("statusBadge").textContent = "동기화 중";
  $("statusMsg").textContent = "LMS 확인 중…";
  try {
    const res = await chrome.runtime.sendMessage({ type: "SYNC_NOW" });
    if (res?.state) renderState(res.state);
    else if (res?.error) $("statusMsg").textContent = res.error;
  } finally {
    $("syncBtn").disabled = false;
  }
});

$("dashBtn").addEventListener("click", () => {
  const apiUrl = $("apiUrl").value.trim();
  const base = apiUrl ? new URL(apiUrl).origin : "https://lmshelper.ilsanworker-882.workers.dev";
  chrome.tabs.create({ url: base });
});

refresh();
