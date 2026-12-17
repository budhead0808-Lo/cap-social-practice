(() => {
  "use strict";

  const STORAGE_KEYS = {
    WRONG: "cap_social_wrong_ids_v1",
    STATS: "cap_social_stats_v1",
    THEME: "cap_social_theme_v1",
  };

  const SUBJECT_LABELS = {
    history: "歷史",
    geography: "地理",
    civics: "公民",
  };

  const LETTERS = ["A", "B", "C", "D"];

  // Combine question banks
  const ALL_QUESTIONS = [
    ...(window.QUESTION_BANK_HISTORY || []),
    ...(window.QUESTION_BANK_GEOGRAPHY || []),
    ...(window.QUESTION_BANK_CIVICS || []),
  ];

  const QUESTION_MAP = new Map(ALL_QUESTIONS.map((q) => [q.id, q]));

  // Application State
  const state = {
    setup: {
      subject: "all",
      topic: "all",
      mode: "practice", // 'practice' | 'exam'
      count: "20",
    },
    quiz: {
      active: false,
      isMockExam: false,
      mode: "practice",
      questions: [], // cloned with possibly shuffled options: { ...q, displayOptions, correctIndex }
      answers: {}, // index -> selected option index
      flagged: new Set(),
      currentIndex: 0,
      startTime: 0,
      timerSeconds: 0,
      timerId: null,
    },
    lastResult: null,
    wrongSubjectFilter: "all",
  };

  // DOM Elements
  const $ = (id) => document.getElementById(id);
  const views = {
    home: $("view-home"),
    quiz: $("view-quiz"),
    result: $("view-result"),
    wrong: $("view-wrong"),
    stats: $("view-stats"),
  };

  // Storage Helpers
  function loadWrongIds() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.WRONG);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  function saveWrongIds(ids) {
    localStorage.setItem(STORAGE_KEYS.WRONG, JSON.stringify([...new Set(ids)]));
    updateWrongBadge();
  }

  function addWrongId(id) {
    const ids = loadWrongIds();
    if (!ids.includes(id)) {
      ids.push(id);
      saveWrongIds(ids);
    }
  }

  function removeWrongId(id) {
    const ids = loadWrongIds().filter((x) => x !== id);
    saveWrongIds(ids);
  }

  function loadStats() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.STATS);
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore
    }
    return {
      bySubject: {
        history: { total: 0, correct: 0 },
        geography: { total: 0, correct: 0 },
        civics: { total: 0, correct: 0 },
      },
      logs: [],
    };
  }

  function saveStats(stats) {
    localStorage.setItem(STORAGE_KEYS.STATS, JSON.stringify(stats));
  }

  // Utility
  function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function formatDuration(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function estimateCapGrade(rate) {
    if (rate >= 0.94) return { grade: "精熟 A++", note: "表現頂尖！已具備會考滿級分實力。" };
    if (rate >= 0.89) return { grade: "精熟 A+", note: "距離 A++ 僅一步之遙，多留意跨科素養與細節。" };
    if (rate >= 0.83) return { grade: "精熟 A", note: "達到精熟門檻！建議針對錯題本單元加強穩固。" };
    if (rate >= 0.72) return { grade: "基礎 B++", note: "基礎穩固，距離精熟 A 只差幾題，衝刺錯題很有機會進階！" };
    if (rate >= 0.58) return { grade: "基礎 B+", note: "觀念大致掌握，建議依各科弱項單元分科複習。" };
    if (rate >= 0.40) return { grade: "基礎 B", note: "已達基本門檻，建議多做即時練習並熟讀詳解。" };
    return { grade: "待加強 C", note: "別灰心！先從單科 10 題即時練習開始，逐題看懂解析。" };
  }

  // Navigation
  function switchView(viewName) {
    Object.entries(views).forEach(([k, el]) => {
      el.classList.toggle("active", k === viewName);
    });
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });

    if (viewName === "wrong") renderWrongBank();
    if (viewName === "stats") renderStats();
  }

  function updateWrongBadge() {
    $("wrongCountBadge").textContent = String(loadWrongIds().length);
  }

  // Initialize Home Counts & Topic Selector
  function initHome() {
    const counts = { history: 0, geography: 0, civics: 0 };
    ALL_QUESTIONS.forEach((q) => {
      if (counts[q.subject] !== undefined) counts[q.subject]++;
    });

    $("totalQuestionsCount").textContent = String(ALL_QUESTIONS.length);
    $("countHistory").textContent = String(counts.history);
    $("countGeo").textContent = String(counts.geography);
    $("countCivics").textContent = String(counts.civics);

    populateTopicSelect();
    updateWrongBadge();
  }

  function populateTopicSelect() {
    const subj = state.setup.subject;
    const select = $("topicSelect");
    const topics = new Set();
    ALL_QUESTIONS.forEach((q) => {
      if (subj === "all" || q.subject === subj) {
        topics.add(q.topic);
      }
    });

    select.innerHTML = "";
    const allOpt = document.createElement("option");
    allOpt.value = "all";
    allOpt.textContent = "全部單元";
    select.appendChild(allOpt);

    [...topics].forEach((t) => {
      const opt = document.createElement("option");
      opt.value = t;
      opt.textContent = t;
      select.appendChild(opt);
    });

    state.setup.topic = "all";
  }

  // Prepare Quiz Questions
  function buildQuizQuestions(pool, shuffleQ, shuffleOpts) {
    const selected = shuffleQ ? shuffleArray(pool) : [...pool];
    return selected.map((q) => {
      if (!shuffleOpts) {
        return {
          ...q,
          displayOptions: [...q.options],
          correctIndex: q.answer,
        };
      }
      const indexed = q.options.map((text, idx) => ({ text, isCorrect: idx === q.answer }));
      const shuffled = shuffleArray(indexed);
      return {
        ...q,
        displayOptions: shuffled.map((o) => o.text),
        correctIndex: shuffled.findIndex((o) => o.isCorrect),
      };
    });
  }

  function startQuiz({ questions, mode, isMockExam = false, timeLimitSec = 0 }) {
    if (questions.length === 0) {
      alert("目前篩選條件下沒有題目，請調整科目或單元。");
      return;
    }

    stopTimer();
    state.quiz = {
      active: true,
      isMockExam,
      mode,
      questions,
      answers: {},
      flagged: new Set(),
      currentIndex: 0,
      startTime: Date.now(),
      timerSeconds: timeLimitSec,
      timerId: null,
    };

    $("quizModeBadge").textContent = isMockExam
      ? "模擬會考"
      : mode === "practice"
      ? "即時練習"
      : "測驗模式";

    if (timeLimitSec > 0) {
      $("examTimerBox").classList.remove("hidden");
      $("examTimerDisplay").textContent = formatDuration(timeLimitSec);
      state.quiz.timerId = setInterval(() => {
        state.quiz.timerSeconds--;
        $("examTimerDisplay").textContent = formatDuration(Math.max(0, state.quiz.timerSeconds));
        if (state.quiz.timerSeconds <= 0) {
          stopTimer();
          alert("測驗時間到，系統將自動交卷！");
          finishQuiz();
        }
      }, 1000);
    } else {
      $("examTimerBox").classList.add("hidden");
    }

    switchView("quiz");
    renderCurrentQuestion();
    renderNavigatorGrid();
  }

  function stopTimer() {
    if (state.quiz.timerId) {
      clearInterval(state.quiz.timerId);
      state.quiz.timerId = null;
    }
  }

  // Render Current Question
  function renderCurrentQuestion() {
    const qz = state.quiz;
    const q = qz.questions[qz.currentIndex];
    const total = qz.questions.length;
    const userAns = qz.answers[qz.currentIndex];
    const isAnswered = userAns !== undefined;

    $("quizProgressText").textContent = `第 ${qz.currentIndex + 1} / ${total} 題`;
    $("quizProgressBar").style.width = `${((qz.currentIndex + 1) / total) * 100}%`;

    const subjTag = $("qSubjectTag");
    subjTag.textContent = SUBJECT_LABELS[q.subject] || q.subject;
    subjTag.className = `tag tag-${q.subject}`;
    $("qTopicTag").textContent = q.topic;
    $("qLevelTag").textContent = q.level;
    $("qStemText").textContent = `${qz.currentIndex + 1}. ${q.stem}`;

    const flagBtn = $("flagQuestionBtn");
    const isFlagged = qz.flagged.has(qz.currentIndex);
    flagBtn.textContent = isFlagged ? "🚩 已標記" : "🚩 標記此題";
    flagBtn.classList.toggle("active", isFlagged);

    const optContainer = $("optionsContainer");
    optContainer.innerHTML = "";

    q.displayOptions.forEach((optText, idx) => {
      const btn = document.createElement("button");
      btn.className = "option-btn";

      if (qz.mode === "practice" && isAnswered) {
        btn.disabled = true;
        if (idx === q.correctIndex) btn.classList.add("correct");
        else if (idx === userAns) btn.classList.add("wrong");
      } else if (isAnswered && idx === userAns) {
        btn.classList.add("selected");
      }

      const letterSpan = document.createElement("span");
      letterSpan.className = "option-letter";
      letterSpan.textContent = LETTERS[idx];

      const textSpan = document.createElement("span");
      textSpan.textContent = optText;

      btn.appendChild(letterSpan);
      btn.appendChild(textSpan);

      btn.addEventListener("click", () => selectOption(idx));
      optContainer.appendChild(btn);
    });

    const expBox = $("explanationBox");
    if (qz.mode === "practice" && isAnswered) {
      expBox.classList.remove("hidden");
      const isRight = userAns === q.correctIndex;
      const badge = $("expResultBadge");
      badge.textContent = isRight ? "答對了！" : `答錯了（正確答案：${LETTERS[q.correctIndex]}）`;
      badge.className = `exp-badge ${isRight ? "ok" : "no"}`;
      $("expText").textContent = q.explanation;
    } else {
      expBox.classList.add("hidden");
    }

    $("prevQuestionBtn").disabled = qz.currentIndex === 0;
    $("nextQuestionBtn").textContent = qz.currentIndex === total - 1 ? "完成並交卷 ✓" : "下一題 →";

    renderNavigatorGrid();
  }

  function selectOption(optIdx) {
    const qz = state.quiz;
    if (qz.mode === "practice" && qz.answers[qz.currentIndex] !== undefined) {
      return;
    }
    qz.answers[qz.currentIndex] = optIdx;
    renderCurrentQuestion();
  }

  function renderNavigatorGrid() {
    const qz = state.quiz;
    const grid = $("questionNavGrid");
    grid.innerHTML = "";

    qz.questions.forEach((q, idx) => {
      const btn = document.createElement("button");
      btn.className = "q-grid-btn";
      btn.textContent = String(idx + 1);

      if (idx === qz.currentIndex) btn.classList.add("current");
      if (qz.flagged.has(idx)) btn.classList.add("flagged");

      const ans = qz.answers[idx];
      if (ans !== undefined) {
        if (qz.mode === "practice") {
          btn.classList.add(ans === q.correctIndex ? "correct-dot" : "wrong-dot");
        } else {
          btn.classList.add("answered");
        }
      }

      btn.addEventListener("click", () => {
        qz.currentIndex = idx;
        renderCurrentQuestion();
      });
      grid.appendChild(btn);
    });
  }

  // Finish Quiz & Calculate Results
  function finishQuiz() {
    const qz = state.quiz;
    if (!qz.active) return;

    const unanswered = qz.questions.length - Object.keys(qz.answers).length;
    if (qz.timerSeconds > 0 && unanswered > 0) {
      const ok = confirm(`還有 ${unanswered} 題尚未作答，確定要現在交卷嗎？`);
      if (!ok) return;
    }

    stopTimer();
    qz.active = false;
    const elapsedSec = Math.max(1, Math.round((Date.now() - qz.startTime) / 1000));

    let correctCount = 0;
    const breakdown = {
      history: { total: 0, correct: 0 },
      geography: { total: 0, correct: 0 },
      civics: { total: 0, correct: 0 },
    };

    const items = qz.questions.map((q, idx) => {
      const userAns = qz.answers[idx];
      const isCorrect = userAns === q.correctIndex;
      if (isCorrect) correctCount++;
      else addWrongId(q.id);

      if (breakdown[q.subject]) {
        breakdown[q.subject].total++;
        if (isCorrect) breakdown[q.subject].correct++;
      }

      return { q, userAns, isCorrect };
    });

    // Save to stats
    const stats = loadStats();
    Object.keys(breakdown).forEach((subj) => {
      stats.bySubject[subj].total += breakdown[subj].total;
      stats.bySubject[subj].correct += breakdown[subj].correct;
    });
    stats.logs.unshift({
      date: new Date().toLocaleString("zh-TW", { hour12: false }),
      title: qz.isMockExam ? "模擬會考（54題）" : qz.mode === "practice" ? "即時練習" : "測驗模式",
      total: qz.questions.length,
      correct: correctCount,
      elapsedSec,
    });
    stats.logs = stats.logs.slice(0, 20);
    saveStats(stats);

    state.lastResult = {
      total: qz.questions.length,
      correct: correctCount,
      elapsedSec,
      isMockExam: qz.isMockExam,
      breakdown,
      items,
    };

    renderResult("all");
    switchView("result");
  }

  function renderResult(filter = "all") {
    const res = state.lastResult;
    if (!res) return;

    const rate = res.total > 0 ? res.correct / res.total : 0;
    const pct = Math.round(rate * 100);

    $("resultTitle").textContent = res.isMockExam ? "模擬會考成績單" : "本次練習成績";
    $("resultSubtitle").textContent = `共 ${res.total} 題・作答耗時 ${formatDuration(res.elapsedSec)}`;
    $("resultScorePercent").textContent = `${pct}%`;
    $("resultScoreFraction").textContent = `${res.correct} / ${res.total} 題`;

    const capBanner = $("capGradeBanner");
    if (res.isMockExam || res.total >= 30) {
      const cap = estimateCapGrade(rate);
      capBanner.classList.remove("hidden");
      $("capGradeText").textContent = cap.grade;
      $("capGradeNote").textContent = cap.note;
    } else {
      capBanner.classList.add("hidden");
    }

    const bdContainer = $("subjectBreakdown");
    bdContainer.innerHTML = "";
    Object.entries(res.breakdown).forEach(([subj, data]) => {
      if (data.total === 0) return;
      const div = document.createElement("div");
      div.className = "breakdown-item";
      const sPct = Math.round((data.correct / data.total) * 100);
      div.innerHTML = `<h4>${SUBJECT_LABELS[subj]}</h4><div><strong>${data.correct} / ${data.total}</strong> 題（${sPct}%）</div>`;
      bdContainer.appendChild(div);
    });

    const wrongItems = res.items.filter((x) => !x.isCorrect);
    $("retryWrongFromResultBtn").disabled = wrongItems.length === 0;
    $("retryWrongFromResultBtn").textContent =
      wrongItems.length > 0 ? `錯題立即重練（${wrongItems.length} 題）` : "全部答對，無錯題！";

    const list = $("reviewListContainer");
    list.innerHTML = "";
    const filtered = filter === "wrong" ? wrongItems : res.items;

    if (filtered.length === 0) {
      list.innerHTML = `<div class="empty-state">太棒了！沒有答錯的題目。</div>`;
      return;
    }

    filtered.forEach((item, i) => {
      const { q, userAns, isCorrect } = item;
      const card = document.createElement("div");
      card.className = `review-item ${isCorrect ? "is-correct" : "is-wrong"}`;

      const tags = document.createElement("div");
      tags.className = "question-tags";
      tags.innerHTML = `<span class="tag tag-${q.subject}">${SUBJECT_LABELS[q.subject]}</span><span class="tag">${q.topic}</span>`;

      const qText = document.createElement("div");
      qText.className = "review-q";
      qText.textContent = `${i + 1}. ${q.stem}`;

      const ansRow = document.createElement("div");
      ansRow.className = "review-ans-row";
      const userLabel =
        userAns !== undefined ? `${LETTERS[userAns]}. ${q.displayOptions[userAns]}` : "未作答";
      const correctLabel = `${LETTERS[q.correctIndex]}. ${q.displayOptions[q.correctIndex]}`;
      ansRow.textContent = `你的答案：${userLabel} ｜ 正確答案：${correctLabel}`;

      const exp = document.createElement("div");
      exp.className = "review-exp";
      exp.textContent = `解析：${q.explanation}`;

      card.appendChild(tags);
      card.appendChild(qText);
      card.appendChild(ansRow);
      card.appendChild(exp);
      list.appendChild(card);
    });
  }

  // Wrong Bank View
  function renderWrongBank() {
    const wrongIds = loadWrongIds();
    const container = $("wrongListContainer");
    container.innerHTML = "";

    const filteredIds = wrongIds.filter((id) => {
      const q = QUESTION_MAP.get(id);
      if (!q) return false;
      return state.wrongSubjectFilter === "all" || q.subject === state.wrongSubjectFilter;
    });

    $("practiceAllWrongBtn").disabled = filteredIds.length === 0;

    if (filteredIds.length === 0) {
      container.innerHTML = `<div class="empty-state">目前沒有錯題紀錄，繼續保持！</div>`;
      return;
    }

    filteredIds.forEach((id, idx) => {
      const q = QUESTION_MAP.get(id);
      const item = document.createElement("div");
      item.className = "review-item is-wrong";

      const topRow = document.createElement("div");
      topRow.style.display = "flex";
      topRow.style.justifyContent = "space-between";
      topRow.style.alignItems = "center";

      const tags = document.createElement("div");
      tags.className = "question-tags";
      tags.style.marginBottom = "0";
      tags.innerHTML = `<span class="tag tag-${q.subject}">${SUBJECT_LABELS[q.subject]}</span><span class="tag">${q.topic}</span>`;

      const removeBtn = document.createElement("button");
      removeBtn.className = "btn btn-sm btn-outline";
      removeBtn.textContent = "已學會，移除";
      removeBtn.addEventListener("click", () => {
        removeWrongId(q.id);
        renderWrongBank();
      });

      topRow.appendChild(tags);
      topRow.appendChild(removeBtn);

      const qStem = document.createElement("div");
      qStem.className = "review-q";
      qStem.textContent = `${idx + 1}. ${q.stem}`;

      const ans = document.createElement("div");
      ans.className = "review-ans-row";
      ans.textContent = `正確答案：${LETTERS[q.answer]}. ${q.options[q.answer]}`;

      const exp = document.createElement("div");
      exp.className = "review-exp";
      exp.textContent = `解析：${q.explanation}`;

      item.appendChild(topRow);
      item.appendChild(qStem);
      item.appendChild(ans);
      item.appendChild(exp);
      container.appendChild(item);
    });
  }

  // Stats View
  function renderStats() {
    const stats = loadStats();
    const grid = $("statsOverviewGrid");
    grid.innerHTML = "";

    let totalAll = 0;
    let correctAll = 0;
    Object.values(stats.bySubject).forEach((s) => {
      totalAll += s.total;
      correctAll += s.correct;
    });

    const overallPct = totalAll > 0 ? Math.round((correctAll / totalAll) * 100) : 0;
    const summaryCards = [
      { label: "累積作答總題數", val: `${totalAll} 題`, sub: `總答對率 ${overallPct}%` },
      ...Object.entries(stats.bySubject).map(([subj, d]) => ({
        label: `${SUBJECT_LABELS[subj]}科累積`,
        val: d.total > 0 ? `${Math.round((d.correct / d.total) * 100)}%` : "尚無紀錄",
        sub: `答對 ${d.correct} / ${d.total} 題`,
      })),
    ];

    summaryCards.forEach((c) => {
      const div = document.createElement("div");
      div.className = "stat-card";
      div.innerHTML = `<div class="muted">${c.label}</div><div class="stat-val">${c.val}</div><div class="muted">${c.sub}</div>`;
      grid.appendChild(div);
    });

    const logBox = $("historyLogContainer");
    logBox.innerHTML = "";
    if (stats.logs.length === 0) {
      logBox.innerHTML = `<div class="empty-state">尚未有測驗紀錄，快去首頁開始第一輪練習吧！</div>`;
      return;
    }

    stats.logs.forEach((log) => {
      const row = document.createElement("div");
      row.className = "review-item";
      const pct = Math.round((log.correct / log.total) * 100);
      row.textContent = `[${log.date}] ${log.title} — 答對 ${log.correct} / ${log.total} 題（${pct}%），耗時 ${formatDuration(log.elapsedSec)}`;
      logBox.appendChild(row);
    });
  }

  // Event Bindings
  function bindEvents() {
    $("navHomeBtn").addEventListener("click", () => switchView("home"));

    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    // Theme
    const savedTheme = localStorage.getItem(STORAGE_KEYS.THEME);
    if (savedTheme === "dark") document.body.classList.add("dark");
    $("themeToggleBtn").addEventListener("click", () => {
      document.body.classList.toggle("dark");
      localStorage.setItem(STORAGE_KEYS.THEME, document.body.classList.contains("dark") ? "dark" : "light");
    });

    // Setup Pills
    $("subjectFilterGroup").addEventListener("click", (e) => {
      const btn = e.target.closest(".pill-select");
      if (!btn) return;
      document.querySelectorAll("#subjectFilterGroup .pill-select").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.setup.subject = btn.dataset.subject;
      populateTopicSelect();
    });

    $("topicSelect").addEventListener("change", (e) => {
      state.setup.topic = e.target.value;
    });

    $("modeFilterGroup").addEventListener("click", (e) => {
      const btn = e.target.closest(".pill-select");
      if (!btn) return;
      document.querySelectorAll("#modeFilterGroup .pill-select").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.setup.mode = btn.dataset.mode;
    });

    $("countFilterGroup").addEventListener("click", (e) => {
      const btn = e.target.closest(".pill-select");
      if (!btn) return;
      document.querySelectorAll("#countFilterGroup .pill-select").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.setup.count = btn.dataset.count;
    });

    // Start Custom Practice
    $("startCustomPracticeBtn").addEventListener("click", () => {
      const shuffleQ = $("shuffleQuestionsCheck").checked;
      const shuffleOpts = $("shuffleOptionsCheck").checked;
      let pool = ALL_QUESTIONS.filter((q) => {
        const matchSubj = state.setup.subject === "all" || q.subject === state.setup.subject;
        const matchTopic = state.setup.topic === "all" || q.topic === state.setup.topic;
        return matchSubj && matchTopic;
      });

      const prepared = buildQuizQuestions(pool, shuffleQ, shuffleOpts);
      const limit = state.setup.count === "all" ? prepared.length : Number(state.setup.count);
      startQuiz({
        questions: prepared.slice(0, limit),
        mode: state.setup.mode,
        isMockExam: false,
      });
    });

    // Quick 10
    $("startQuick10Btn").addEventListener("click", () => {
      const prepared = buildQuizQuestions(ALL_QUESTIONS, true, true).slice(0, 10);
      startQuiz({ questions: prepared, mode: "practice", isMockExam: false });
    });

    // Mock Exam 54 Q / 70 min (18 History + 18 Geo + 18 Civics if available)
    $("startMockExamBtn").addEventListener("click", () => {
      const h = shuffleArray(ALL_QUESTIONS.filter((q) => q.subject === "history")).slice(0, 18);
      const g = shuffleArray(ALL_QUESTIONS.filter((q) => q.subject === "geography")).slice(0, 18);
      const c = shuffleArray(ALL_QUESTIONS.filter((q) => q.subject === "civics")).slice(0, 18);
      const combined = buildQuizQuestions([...h, ...g, ...c], false, true);
      startQuiz({
        questions: combined,
        mode: "exam",
        isMockExam: true,
        timeLimitSec: 70 * 60,
      });
    });

    // Quiz Controls
    $("prevQuestionBtn").addEventListener("click", () => {
      if (state.quiz.currentIndex > 0) {
        state.quiz.currentIndex--;
        renderCurrentQuestion();
      }
    });

    $("nextQuestionBtn").addEventListener("click", () => {
      if (state.quiz.currentIndex < state.quiz.questions.length - 1) {
        state.quiz.currentIndex++;
        renderCurrentQuestion();
      } else {
        finishQuiz();
      }
    });

    $("flagQuestionBtn").addEventListener("click", () => {
      const idx = state.quiz.currentIndex;
      if (state.quiz.flagged.has(idx)) state.quiz.flagged.delete(idx);
      else state.quiz.flagged.add(idx);
      renderCurrentQuestion();
    });

    $("finishQuizBtn").addEventListener("click", finishQuiz);

    // Result Controls
    $("reviewFilterGroup").addEventListener("click", (e) => {
      const btn = e.target.closest(".pill-select");
      if (!btn) return;
      document.querySelectorAll("#reviewFilterGroup .pill-select").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      renderResult(btn.dataset.review);
    });

    $("retryWrongFromResultBtn").addEventListener("click", () => {
      if (!state.lastResult) return;
      const wrongQs = state.lastResult.items.filter((x) => !x.isCorrect).map((x) => QUESTION_MAP.get(x.q.id)).filter(Boolean);
      const prepared = buildQuizQuestions(wrongQs, true, false);
      startQuiz({ questions: prepared, mode: "practice", isMockExam: false });
    });

    $("backToHomeFromResultBtn").addEventListener("click", () => switchView("home"));

    // Wrong Bank Controls
    $("wrongSubjectFilter").addEventListener("click", (e) => {
      const btn = e.target.closest(".pill-select");
      if (!btn) return;
      document.querySelectorAll("#wrongSubjectFilter .pill-select").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.wrongSubjectFilter = btn.dataset.subject;
      renderWrongBank();
    });

    $("practiceAllWrongBtn").addEventListener("click", () => {
      const ids = loadWrongIds();
      const pool = ids
        .map((id) => QUESTION_MAP.get(id))
        .filter((q) => q && (state.wrongSubjectFilter === "all" || q.subject === state.wrongSubjectFilter));
      const prepared = buildQuizQuestions(pool, true, true);
      startQuiz({ questions: prepared, mode: "practice", isMockExam: false });
    });

    $("clearAllWrongBtn").addEventListener("click", () => {
      if (confirm("確定要清空所有錯題紀錄嗎？")) {
        saveWrongIds([]);
        renderWrongBank();
      }
    });

    $("resetStatsBtn").addEventListener("click", () => {
      if (confirm("確定要清除所有學習統計與測驗紀錄嗎？")) {
        localStorage.removeItem(STORAGE_KEYS.STATS);
        renderStats();
      }
    });

    // Keyboard Shortcuts during Quiz
    document.addEventListener("keydown", (e) => {
      if (!state.quiz.active || !views.quiz.classList.contains("active")) return;
      if (["1", "2", "3", "4"].includes(e.key)) {
        selectOption(Number(e.key) - 1);
      } else if (e.key === "ArrowLeft" && state.quiz.currentIndex > 0) {
        state.quiz.currentIndex--;
        renderCurrentQuestion();
      } else if (e.key === "ArrowRight") {
        if (state.quiz.currentIndex < state.quiz.questions.length - 1) {
          state.quiz.currentIndex++;
          renderCurrentQuestion();
        }
      }
    });
  }

  // Boot
  initHome();
  bindEvents();
})();
