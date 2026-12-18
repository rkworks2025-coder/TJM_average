// 対象スプレッドシートのCSVエクスポートURL
const CSV_URL = 'https://docs.google.com/spreadsheets/d/1o2wFoiKo-7Vtre7AdfuGeZdUPM5nO6Qg_XzU9Pb7eMU/export?format=csv&gid=0';

// --- DOM要素の取得 ---
const mainView = document.getElementById('main-view');
const countVal = document.getElementById('countVal');
const avgVal = document.getElementById('avgVal');
const vphVal = document.getElementById('vphVal');
const netTimeVal = document.getElementById('netTimeVal');
const restTimeVal = document.getElementById('restTimeVal');
const loadingMsg = document.getElementById('loadingMsg');

const startBtn = document.getElementById('startBtn');
const calcBtn = document.getElementById('calcBtn');
const restToggleBtn = document.getElementById('restToggleBtn');
const editBtn = document.getElementById('editBtn');

const editView = document.getElementById('edit-view');
const editStartTime = document.getElementById('editStartTime');
const restHistoryList = document.getElementById('restHistoryList');
const addRestBtn = document.getElementById('addRestBtn');
const completeEditBtn = document.getElementById('completeEditBtn');
const cancelEditBtn = document.getElementById('cancelEditBtn');

// --- 状態管理（State） ---
let appState = {
  startTime: null,
  rests: [],
  isResting: false          
};

let lastFetchedCount = 0;
let lastFetchedTotalDuration = 0;

// --- 保存キー ---
// 同一オリジン（rkworks2025-coder.github.io）のRK_portalが担当者切替等で
// localStorageを全消去する際、tjm:接頭辞のキーは消去対象外となるため、
// 戸島用の計測データは tjm: 付きのキーで保存する。
const STATE_KEY = 'tjm:workMonitorState';
const LEGACY_STATE_KEY = 'workMonitorState';

// ===== 旧キー(workMonitorState)→新キー(tjm:workMonitorState) 移行 =====
// ・新キーに既に値がある場合は上書きしない（移行後のデータを壊さない）
// ・旧キーは削除しない（同一オリジンのRK_portal側が同じキー名を使っているため）
(function migrateLegacyStateKey() {
  try {
    if (localStorage.getItem(STATE_KEY) === null) {
      const legacy = localStorage.getItem(LEGACY_STATE_KEY);
      if (legacy !== null) localStorage.setItem(STATE_KEY, legacy);
    }
  } catch (e) {
    console.warn("legacy key migration failed", e);
  }
})();

// --- 初期化処理 ---
function init() {
  const savedState = localStorage.getItem(STATE_KEY);
  if (savedState) {
    try {
      appState = JSON.parse(savedState);
    } catch (e) {
      console.error("State parse error", e);
    }
  }
  // 台数の手動補正は廃止。以前の版で保存された補正値は捨てる
  if ('manualCountOffset' in appState) {
    delete appState.manualCountOffset;
    saveState();
  }
  updateMainUI();
}

function saveState() {
  localStorage.setItem(STATE_KEY, JSON.stringify(appState));
}

/**
 * 日本時間(JST)の文字列を、ブラウザの解釈に頼らず確実にDateオブジェクトへ変換する
 * @param {string} dateStr "2026/04/21 10:00:00" 形式を想定
 */
function parseJSTDate(dateStr) {
  if (!dateStr) return null;
  // ハイフンをスラッシュに置換してブラウザのUTC誤認（ISO形式判定）を防ぐ
  const normalizedStr = dateStr.replace(/-/g, '/');
  const d = new Date(normalizedStr);
  if (isNaN(d.getTime())) return null;
  return d;
}

// 日時フォーマット変換 (input[type="datetime-local"]用)
function formatForDateTimeInput(timestamp) {
  if (!timestamp) return '';
  const d = new Date(timestamp);
  const tzOffset = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - tzOffset).toISOString().slice(0, 16);
}

// 合計休憩時間の計算
function calculateTotalRestTimeMs(referenceTimeMs) {
  let total = 0;
  const now = referenceTimeMs || Date.now();
  
  appState.rests.forEach(r => {
    const rStart = r.start;
    const rEnd = r.end ? r.end : now;
    if (rStart && rEnd > rStart) {
      total += (rEnd - rStart);
    }
  });
  return total;
}

// メイン画面の表示更新
function updateMainUI() {
  if (!appState.startTime) {
    countVal.innerHTML = `0<span class="unit">台</span>`;
    avgVal.innerHTML = `--<span class="unit">min</span>`;
    vphVal.innerHTML = `--<span class="unit">台</span>`;
    netTimeVal.innerHTML = `0<span class="unit">h</span>0<span class="unit">m</span>`;
    restTimeVal.innerHTML = `0<span class="unit">m</span>`;
    restToggleBtn.textContent = "☕️ 休憩開始";
    restToggleBtn.classList.remove('resting');
    return;
  }

  if (appState.isResting) {
    restToggleBtn.textContent = "▶️ 休憩終了(再開)";
    restToggleBtn.classList.add('resting');
  } else {
    restToggleBtn.textContent = "☕️ 休憩開始";
    restToggleBtn.classList.remove('resting');
  }

  const now = Date.now();
  const totalElapsedMs = now - appState.startTime;
  const totalRestMs = calculateTotalRestTimeMs(now);
  const netWorkMs = Math.max(0, totalElapsedMs - totalRestMs);

  const netHours = Math.floor(netWorkMs / (1000 * 60 * 60));
  const netMinutes = Math.floor((netWorkMs % (1000 * 60 * 60)) / (1000 * 60));
  netTimeVal.innerHTML = `${netHours}<span class="unit">h</span>${netMinutes}<span class="unit">m</span>`;

  const restMinutes = Math.floor(totalRestMs / (1000 * 60));
  restTimeVal.innerHTML = `${restMinutes}<span class="unit">m</span>`;

  // 現在のトータル台数算出 (表示用)：記録（解錠〜施錠）がある車両の台数そのもの
  const totalCount = lastFetchedCount;
  countVal.innerHTML = `${totalCount}<span class="unit">台</span>`;

  // 平均時間の計算：記録（CSV）がある分だけで算出し、不整合を防ぐ
  const avg = lastFetchedCount > 0 ? (lastFetchedTotalDuration / lastFetchedCount).toFixed(1) : "--";
  avgVal.innerHTML = `${avg}<span class="unit">min</span>`;

  const netWorkHoursDecimal = netWorkMs / (1000 * 60 * 60);
  const vph = netWorkHoursDecimal > 0 ? (totalCount / netWorkHoursDecimal).toFixed(1) : "--";
  vphVal.innerHTML = `${vph}<span class="unit">台/h</span>`;
}

// --- メイン画面のアクション ---
startBtn.addEventListener('click', () => {
  if (window.confirm("時刻をリセットして新しく計測を開始しますか？")) {
    appState = {
      startTime: Date.now(),
      rests: [],
      isResting: false
    };
    lastFetchedCount = 0;
    lastFetchedTotalDuration = 0;
    saveState();
    updateMainUI();
    alert("作業計測をスタートしました。");
  }
});

restToggleBtn.addEventListener('click', () => {
  if (!appState.startTime) {
    alert("まずは「作業開始」ボタンを押してください。");
    return;
  }

  if (appState.isResting) {
    const activeRest = appState.rests.find(r => r.end === null);
    if (activeRest) activeRest.end = Date.now();
    appState.isResting = false;
  } else {
    appState.rests.push({ start: Date.now(), end: null });
    appState.isResting = true;
  }
  saveState();
  updateMainUI();
});

function parseCSVLine(text) {
  const ret = [];
  let insideQuote = false;
  let value = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (insideQuote && text[i+1] === '"') {
        value += '"';
        i++;
      } else {
        insideQuote = !insideQuote;
      }
    } else if (c === ',' && !insideQuote) {
      ret.push(value);
      value = '';
    } else {
      value += c;
    }
  }
  ret.push(value);
  return ret;
}

// 開始時刻が消えていた場合の自動復元で、
// 「記録と記録の間がこれ以上空いたら別の回の作業」とみなす間隔。
// 夕方〜翌明け方のように日付をまたぐ作業があるため、日付ではなく空き時間で区切る。
const SESSION_GAP_MS = 5 * 60 * 60 * 1000; // 5時間

/**
 * 記録（解錠・施錠の日時・作業時間[分]）の配列を、SESSION_GAP_MS 以上の空きで区切って
 * 1回分の作業ごとにまとめる（古い順）。
 * 各回の開始時刻は「最初の車両の解錠時刻」、終了時刻は「最後の車両の施錠時刻」。
 */
function splitSessions(records) {
  const sorted = records.slice().sort((a, b) => a.unlock - b.unlock);
  const sessions = [];
  let cur = null;
  sorted.forEach(r => {
    if (!cur || r.unlock - cur.end >= SESSION_GAP_MS) {
      cur = { start: r.unlock, end: r.lock, count: 0, totalDuration: 0 };
      sessions.push(cur);
    }
    if (r.lock > cur.end) cur.end = r.lock;
    cur.count++;
    cur.totalDuration += r.duration;
  });
  return sessions;
}

/**
 * 記録の配列から、直近の作業（今回）の開始時刻を推定する。
 * 最新の記録自体が現在から SESSION_GAP_MS 以上前なら、作業中ではないとして null。
 */
function estimateSessionStart(records, nowMs) {
  const sessions = splitSessions(records);
  if (sessions.length === 0) return null;
  const last = sessions[sessions.length - 1];
  if (nowMs - last.end >= SESSION_GAP_MS) return null;
  return last.start;
}

/**
 * "1:05" のような時刻文字列を { h, m } に変換する。読めなければ null。
 */
function parseHM(str) {
  const m = /^\s*(\d{1,2}):(\d{2})/.exec(str || '');
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const mi = parseInt(m[2], 10);
  if (h > 23 || mi > 59) return null;
  return { h: h, m: mi };
}

const HALF_DAY_MS = 12 * 60 * 60 * 1000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 解錠・施錠の時刻（時:分のみ）に日付を付けて日時(ms)にする。
 * 日付はタイヤ点検の保存時刻(timestamp_iso)の日付を使い、
 * 0時をまたいで12時間以上ずれる場合は前日・翌日に直す。
 * 施錠が解錠より前になる場合は、0時をまたいだとして翌日にする。
 */
function buildWorkTimes(tsDate, unlockHM, lockHM) {
  const base = new Date(tsDate.getFullYear(), tsDate.getMonth(), tsDate.getDate());
  let unlock = new Date(base.getFullYear(), base.getMonth(), base.getDate(), unlockHM.h, unlockHM.m).getTime();
  const diff = unlock - tsDate.getTime();
  if (diff > HALF_DAY_MS) unlock -= ONE_DAY_MS;
  else if (diff < -HALF_DAY_MS) unlock += ONE_DAY_MS;

  const u = new Date(unlock);
  let lock = new Date(u.getFullYear(), u.getMonth(), u.getDate(), lockHM.h, lockHM.m).getTime();
  if (lock < unlock) lock += ONE_DAY_MS;
  return { unlock: unlock, lock: lock };
}

/**
 * スプレッドシート(CSV)から全記録を読み込む。
 * 1台＝1行。数えるのは解錠(S列)・施錠(T列)・作業時間(Y列)がそろった行だけ。
 * ・解錠も施錠も空の行（タイヤ点検だけ済んで作業中の車両など）は数えない
 * ・どれかが欠けている／読めない行は records に入れず、anomalies として返す
 */
async function fetchRecords() {
  const res = await fetch(CSV_URL, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP通信エラー: ${res.status}`);
  const csvText = await res.text();

  const lines = csvText.split(/\r?\n/);
  const records = [];
  const anomalies = [];

  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    
    const cols = parseCSVLine(lines[i]);
    // 列数チェック：SSの仕様(25列)と1ミリでも異なればエラー
    if (cols.length < 25) {
      throw new Error(`CSVの列数が不足しています (行:${i+1}, 取得数:${cols.length})。SSの構成を確認してください。`);
    }

    const tsStr = cols[0];  
    const plate = cols[2];
    const unlockStr = (cols[18] || '').trim();
    const lockStr = (cols[19] || '').trim();
    const durStr = (cols[24] || '').trim(); 

    // 解錠・施錠とも空 = 作業の記録が無い行（作業中の車両など）
    if (!unlockStr && !lockStr) continue;

    // JSTとして厳密にパース
    const rowTime = parseJSTDate(tsStr);
    const unlockHM = parseHM(unlockStr);
    const lockHM = parseHM(lockStr);
    const duration = parseFloat(durStr);

    const problems = [];
    if (!rowTime) problems.push('記録時刻(A列)が読めない');
    if (!unlockHM) problems.push('解錠時刻(S列)が空か読めない');
    if (!lockHM) problems.push('施錠時刻(T列)が空か読めない');
    if (isNaN(duration)) problems.push('作業時間(Y列)が空か読めない');

    if (problems.length > 0) {
      anomalies.push({
        row: i + 1,
        plate: plate,
        time: rowTime ? rowTime.getTime() : null,
        reason: problems.join('・')
      });
      continue;
    }

    const t = buildWorkTimes(rowTime, unlockHM, lockHM);
    records.push({ unlock: t.unlock, lock: t.lock, duration: duration });
  }
  return { records: records, anomalies: anomalies };
}

/**
 * 記録がおかしい行のうち、対象期間（sinceMs以降。記録時刻が読めない行は常に対象）の
 * ものがあれば、数えずに飛ばしたことを画面で知らせる。
 */
function alertAnomalies(anomalies, sinceMs) {
  const targets = anomalies.filter(a => a.time === null || a.time >= sinceMs);
  if (targets.length === 0) return;
  const lines = targets.map(a => `・${a.row}行目 ${a.plate || ''}：${a.reason}`);
  alert(`次の行は記録に不備があるため、台数と時間に含めていません。Tirelogシートを確認してください。\n\n${lines.join('\n')}`);
}

/**
 * 開始時刻以降に解錠した車両を集計して画面に反映する。
 */
async function runCalc() {
  loadingMsg.style.display = 'block';

  try {
    const { records, anomalies } = await fetchRecords();
    let count = 0;
    let totalDuration = 0;

    // 開始時刻が消えている場合は、記録から直近の作業の開始時刻を自動復元する
    if (!appState.startTime) {
      const estimated = estimateSessionStart(records, Date.now());
      if (estimated === null) {
        alert("まずは「作業開始」ボタンを押してください。");
        return;
      }
      appState = {
        startTime: estimated,
        rests: [],
        isResting: false
      };
      saveState();
    }

    records.forEach(r => {
      // 開始時刻（JSTベース）と解錠時刻を比較
      if (r.unlock >= appState.startTime) {
        count++;
        totalDuration += r.duration;
      }
    });

    lastFetchedCount = count;
    lastFetchedTotalDuration = totalDuration;
    updateMainUI();

    // 開始時刻の1日前以降に記録された行の不備を知らせる
    alertAnomalies(anomalies, appState.startTime - ONE_DAY_MS);

  } catch (err) {
    console.error("Critical Analysis Error: ", err);
    alert(`エラーが発生しました: ${err.message}`);
    // 異常検知時は処理を停止し、古いデータを表示させないためにリロードを検討
  } finally {
    loadingMsg.style.display = 'none';
  }
}

calcBtn.addEventListener('click', runCalc);


// --- 編集画面のロジック ---
function openEditView() {
  mainView.classList.add('hidden');
  editView.classList.remove('hidden');

  editStartTime.value = formatForDateTimeInput(appState.startTime);

  renderRestHistoryEdit();
}

function renderRestHistoryEdit() {
  restHistoryList.innerHTML = '';
  appState.rests.forEach((r, index) => {
    const itemDiv = document.createElement('div');
    itemDiv.className = 'rest-item';
    
    const inputsDiv = document.createElement('div');
    inputsDiv.className = 'rest-time-inputs';
    
    const startInput = document.createElement('input');
    startInput.type = 'datetime-local';
    startInput.value = formatForDateTimeInput(r.start);
    startInput.dataset.index = index;
    startInput.dataset.type = 'start';
    startInput.className = 'edit-input rest-edit-field';

    const endInput = document.createElement('input');
    endInput.type = 'datetime-local';
    endInput.value = r.end ? formatForDateTimeInput(r.end) : '';
    endInput.dataset.index = index;
    endInput.dataset.type = 'end';
    endInput.className = 'edit-input rest-edit-field';
    endInput.placeholder = '終了時刻 (空欄で計測中)';

    inputsDiv.appendChild(startInput);
    inputsDiv.appendChild(endInput);

    const delBtn = document.createElement('button');
    delBtn.className = 'btn-delete';
    delBtn.textContent = '🗑️ 削除';
    delBtn.onclick = () => {
      if(window.confirm("この休憩履歴を削除しますか？")) {
        appState.rests.splice(index, 1);
        renderRestHistoryEdit();
      }
    };

    itemDiv.appendChild(inputsDiv);
    itemDiv.appendChild(delBtn);
    restHistoryList.appendChild(itemDiv);
  });
}

editBtn.addEventListener('click', () => {
  if (!appState.startTime) {
    alert("データがありません。「作業開始」を先に行ってください。");
    return;
  }
  openEditView();
});

addRestBtn.addEventListener('click', () => {
  appState.rests.push({ start: Date.now(), end: Date.now() + (1000 * 60 * 10) }); 
  renderRestHistoryEdit();
});

cancelEditBtn.addEventListener('click', () => {
  const savedState = localStorage.getItem(STATE_KEY);
  if (savedState) {
    appState = JSON.parse(savedState);
  }
  editView.classList.add('hidden');
  mainView.classList.remove('hidden');
});

completeEditBtn.addEventListener('click', () => {
  if (!window.confirm("変更内容を保存しますか？")) return;

  if (editStartTime.value) {
    appState.startTime = new Date(editStartTime.value).getTime();
  }

  const restFields = document.querySelectorAll('.rest-edit-field');
  const newRests = [];
  let isAnyRestActive = false;

  appState.rests.forEach((_, idx) => {
    const sInput = document.querySelector(`input[data-index="${idx}"][data-type="start"]`);
    const eInput = document.querySelector(`input[data-index="${idx}"][data-type="end"]`);
    
    if (sInput && sInput.value) {
      const sTime = new Date(sInput.value).getTime();
      const eTime = eInput && eInput.value ? new Date(eInput.value).getTime() : null;
      
      newRests.push({ start: sTime, end: eTime });
      if (eTime === null) isAnyRestActive = true;
    }
  });

  appState.rests = newRests;
  appState.isResting = isAnyRestActive; 

  saveState();
  updateMainUI();

  editView.classList.add('hidden');
  mainView.classList.remove('hidden');

  // 開始時刻を直した場合に備え、新しい開始時刻でその場で数え直す
  runCalc();
});

// --- 過去の作業実績画面 ---
const HISTORY_DAYS = 31; // 遡って表示する期間（日）

const historyBtn = document.getElementById('historyBtn');
const historyView = document.getElementById('history-view');
const histPrevBtn = document.getElementById('histPrevBtn');
const histNextBtn = document.getElementById('histNextBtn');
const histTitle = document.getElementById('histTitle');
const histRange = document.getElementById('histRange');
const histCountVal = document.getElementById('histCountVal');
const histAvgVal = document.getElementById('histAvgVal');
const histVphVal = document.getElementById('histVphVal');
const histNetTimeVal = document.getElementById('histNetTimeVal');
const histLoadingMsg = document.getElementById('histLoadingMsg');
const histBackBtn = document.getElementById('histBackBtn');

let historySessions = []; // 新しい順。[0]=前回
let historyIndex = 0;

function formatMonthDayTime(ms) {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

function renderHistory() {
  if (historySessions.length === 0) {
    histTitle.textContent = '記録なし';
    histRange.textContent = `直近${HISTORY_DAYS}日に終わった作業がありません`;
    histCountVal.innerHTML = `--<span class="unit">台</span>`;
    histAvgVal.innerHTML = `--<span class="unit">min</span>`;
    histVphVal.innerHTML = `--<span class="unit">台/h</span>`;
    histNetTimeVal.innerHTML = `--<span class="unit">h</span>--<span class="unit">m</span>`;
    histPrevBtn.disabled = true;
    histNextBtn.disabled = true;
    return;
  }

  const ses = historySessions[historyIndex];
  histTitle.textContent = historyIndex === 0 ? '前回' : `${historyIndex + 1}回前`;
  histRange.textContent = `${formatMonthDayTime(ses.start)} 〜 ${formatMonthDayTime(ses.end)}`;

  const netWorkMs = Math.max(0, ses.end - ses.start);
  const netHours = Math.floor(netWorkMs / (1000 * 60 * 60));
  const netMinutes = Math.floor((netWorkMs % (1000 * 60 * 60)) / (1000 * 60));
  const avg = ses.count > 0 ? (ses.totalDuration / ses.count).toFixed(1) : '--';
  const netWorkHoursDecimal = netWorkMs / (1000 * 60 * 60);
  const vph = netWorkHoursDecimal > 0 ? (ses.count / netWorkHoursDecimal).toFixed(1) : '--';

  histCountVal.innerHTML = `${ses.count}<span class="unit">台</span>`;
  histAvgVal.innerHTML = `${avg}<span class="unit">min</span>`;
  histVphVal.innerHTML = `${vph}<span class="unit">台/h</span>`;
  histNetTimeVal.innerHTML = `${netHours}<span class="unit">h</span>${netMinutes}<span class="unit">m</span>`;

  // ◀ = さらに前の回、▶ = 新しい回
  histPrevBtn.disabled = historyIndex >= historySessions.length - 1;
  histNextBtn.disabled = historyIndex <= 0;
}

historyBtn.addEventListener('click', async () => {
  mainView.classList.add('hidden');
  historyView.classList.remove('hidden');
  historySessions = [];
  historyIndex = 0;
  histTitle.textContent = '前回';
  histRange.textContent = '';
  histPrevBtn.disabled = true;
  histNextBtn.disabled = true;
  histLoadingMsg.style.display = 'block';

  try {
    const { records, anomalies } = await fetchRecords();
    const now = Date.now();
    const sessions = splitSessions(records);
    // 作業中の今回（最新の記録から SESSION_GAP_MS 未満）は除外し、終わった回だけを対象にする
    if (sessions.length > 0 && now - sessions[sessions.length - 1].end < SESSION_GAP_MS) {
      sessions.pop();
    }
    const since = now - HISTORY_DAYS * 24 * 60 * 60 * 1000;
    historySessions = sessions.filter(ses => ses.end >= since).reverse();
    renderHistory();
    alertAnomalies(anomalies, since);
  } catch (err) {
    console.error("History Load Error: ", err);
    alert(`エラーが発生しました: ${err.message}`);
  } finally {
    histLoadingMsg.style.display = 'none';
  }
});

histPrevBtn.addEventListener('click', () => {
  if (historyIndex < historySessions.length - 1) {
    historyIndex++;
    renderHistory();
  }
});

histNextBtn.addEventListener('click', () => {
  if (historyIndex > 0) {
    historyIndex--;
    renderHistory();
  }
});

histBackBtn.addEventListener('click', () => {
  historyView.classList.add('hidden');
  mainView.classList.remove('hidden');
});

init();
