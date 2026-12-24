chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "PARSE_LMS_HTML") return;

  try {
    const doc = new DOMParser().parseFromString(message.html || "", "text/html");
    const clean = (el) => (el?.textContent || "").replace(/\s+/g, " ").trim();

    const looksLikeLogin = Boolean(
      doc.querySelector('input[type="password"]') &&
      !doc.querySelector(".todolist_pop")
    );

    const items = [...doc.querySelectorAll(".todolist_pop li")]
      .map((li) => ({
        category: clean(li.querySelector(".cata")) || "기타",
        lecture: clean(li.querySelector(".lec_name")) || "강의명 미상",
        title: clean(li.querySelector(".subject")) || "제목 없음",
        date: clean(li.querySelector(".date")),
        source_key: li.querySelector("a[href]")?.getAttribute("href") || ""
      }))
      .filter((x) => x.title !== "제목 없음" || x.lecture !== "강의명 미상");

    sendResponse({ ok: true, items, looksLikeLogin });
  } catch (err) {
    sendResponse({ ok: false, error: err?.message || "HTML 파싱 실패" });
  }
});
