const path = require('node:path'); // 載入路徑工具以定位靜態網頁目錄。
const { timingSafeEqual } = require('node:crypto'); // 載入安全字串比較工具驗證教師密碼。
const express = require('express'); // 載入 Express 建立網頁伺服器。
const { createServer } = require('node:http'); // 載入 HTTP 伺服器以供 Socket.IO 共用。
const { Server } = require('socket.io'); // 載入 Socket.IO 建立即時多人連線。

const app = express(); // 建立 Express 應用程式。
const httpServer = createServer(app); // 建立 Express 與 Socket.IO 共用的 HTTP 伺服器。
const allowedOrigins = (process.env.ALLOW_ORIGIN || '').split(',').map((origin) => origin.trim()).filter(Boolean); // 讀取一個或多個允許跨網域連線的來源網址。
const io = new Server(httpServer, { cors: { origin: allowedOrigins.length ? allowedOrigins : false } }); // 只允許環境變數指定的跨網域來源。
const port = Number.parseInt(process.env.PORT || '3000', 10); // 讀取服務埠號並預設為 3000。
const players = new Map(); // 保存目前在線玩家的位置與身分。
const scores = new Map(); // 保存本局排行榜資料並僅保留於記憶體。
let roundStartedAt = Date.now(); // 以伺服器時間記錄本局開始時間。
let nextCompletionOrder = 1; // 保存下一個完成玩家的伺服器排序號碼。

app.use(express.static(path.join(__dirname, 'public'))); // 將 public 資料夾中的網頁與靜態檔案公開提供。

function isRecord(value) { // 確認收到的事件資料為一般物件。
  return value !== null && typeof value === 'object' && !Array.isArray(value); // 排除 null、陣列與非物件資料。
} // 結束一般物件檢查函式。

function emitClientError(socket, message) { // 將無效輸入錯誤明確通知指定玩家。
  socket.emit('serverError', { message }); // 傳送可供前端顯示的錯誤訊息。
} // 結束錯誤通知函式。

function getPlayerSnapshot() { // 建立目前在線玩家的安全公開資料。
  return [...players.entries()].map(([id, player]) => ({ id, nickname: player.nickname, characterId: player.characterId, x: player.x, z: player.z, facing: player.facing })); // 不公開密碼或排行榜內部資料。
} // 結束在線玩家資料整理函式。

function getRankSnapshot() { // 依完賽先後與答對數建立排行榜資料。
  return [...scores.entries()].map(([id, score]) => ({ id, nickname: score.nickname, characterId: score.characterId, correct: score.correct, firstCorrect: score.firstCorrect, completed: score.completed, completionOrder: score.completionOrder, elapsedMs: score.elapsedMs })).sort((a, b) => { // 複製資料並建立穩定排序。
    if (a.completed !== b.completed) return a.completed ? -1 : 1; // 已完成玩家優先顯示。
    if (a.completed && b.completed) return a.completionOrder - b.completionOrder; // 已完成玩家依伺服器記錄的順序排列。
    return b.correct - a.correct || b.firstCorrect - a.firstCorrect || a.nickname.localeCompare(b.nickname, 'zh-Hant'); // 未完成玩家依答對數、首次答對數與暱稱排序。
  }); // 結束排行榜排序。
} // 結束排行榜資料整理函式。

function broadcastRank() { // 將最新排行榜廣播給所有連線玩家。
  io.emit('rank', getRankSnapshot()); // 傳送排行榜陣列。
} // 結束排行榜廣播函式。

function isValidNickname(nickname) { // 驗證暱稱是否為安全且長度合規的文字。
  return typeof nickname === 'string' && [...nickname.trim()].length > 0 && [...nickname.trim()].length <= 12 && !/[\u0000-\u001f\u007f]/u.test(nickname); // 拒絕空白、控制字元與超過 12 個字的暱稱。
} // 結束暱稱驗證函式。

function validTeacherKey(candidate) { // 使用常數時間比較驗證教師密碼。
  const expected = process.env.TEACHER_KEY; // 讀取伺服器環境變數中的教師密碼。
  if (typeof expected !== 'string' || expected.length === 0 || typeof candidate !== 'string') return false; // 未設定密碼或輸入型別錯誤時一律拒絕重置。
  const expectedBuffer = Buffer.from(expected); // 將正確密碼轉成位元組以供安全比較。
  const candidateBuffer = Buffer.from(candidate); // 將輸入密碼轉成位元組以供安全比較。
  return expectedBuffer.length === candidateBuffer.length && timingSafeEqual(expectedBuffer, candidateBuffer); // 長度相同時使用常數時間函式比對密碼。
} // 結束教師密碼檢查函式。

io.on('connection', (socket) => { // 接受新的 Socket.IO 連線並註冊遊戲事件。
  socket.emit('players', getPlayerSnapshot()); // 新玩家連線時先傳送目前所有在線玩家。
  socket.emit('rank', getRankSnapshot()); // 新玩家連線時先傳送目前排行榜。
  socket.on('join', (payload) => { // 接收玩家加入遊戲事件。
    if (!isRecord(payload) || !isValidNickname(payload.nickname) || !Number.isInteger(payload.characterId) || payload.characterId < 0 || payload.characterId > 5) { emitClientError(socket, '加入資料無效：暱稱需為 1 至 12 字，角色編號需為 0 至 5。'); return; } // 驗證暱稱及角色編號範圍。
    const nickname = payload.nickname.trim(); // 移除暱稱頭尾空白以維持顯示一致。
    const existing = scores.get(socket.id); // 查詢此連線是否已有本局分數紀錄。
    const player = { nickname, characterId: payload.characterId, x: 0, z: 0, facing: 0 }; // 建立玩家初始位置及角色資料。
    players.set(socket.id, player); // 將玩家加入在線清單。
    if (!existing) scores.set(socket.id, { nickname, characterId: payload.characterId, correct: 0, firstCorrect: 0, completed: false, completionOrder: null, elapsedMs: null, startedAt: Date.now() }); // 以伺服器時間記錄新玩家本局計時起點。
    else { existing.nickname = nickname; existing.characterId = payload.characterId; } // 玩家重複加入時更新本局顯示資料。
    socket.emit('joined', { id: socket.id, roundStartedAt }); // 回傳伺服器玩家識別碼與本局開始時間。
    socket.emit('players', getPlayerSnapshot()); // 回傳加入後的完整在線玩家清單。
    broadcastRank(); // 將新增或更新後的排行榜廣播給所有玩家。
  }); // 結束玩家加入事件處理。
  socket.on('move', (payload) => { // 接收玩家位置與面向更新事件。
    if (!players.has(socket.id)) { emitClientError(socket, '請先加入遊戲才能移動。'); return; } // 未加入遊戲的連線不得更新玩家位置。
    if (!isRecord(payload) || !Number.isFinite(payload.x) || !Number.isFinite(payload.z) || !Number.isFinite(payload.facing) || payload.x < -100 || payload.x > 100 || payload.z < -100 || payload.z > 100 || payload.facing < -Math.PI * 2 || payload.facing > Math.PI * 2) { emitClientError(socket, '移動資料超出範圍。'); return; } // 驗證座標與面向均為有限且位於允許範圍內的數字。
    const player = players.get(socket.id); // 取得此連線的玩家資料。
    player.x = payload.x; // 更新玩家水平座標。
    player.z = payload.z; // 更新玩家深度座標。
    player.facing = payload.facing; // 更新玩家面向角度。
  }); // 結束玩家移動事件處理。
  socket.on('progress', (payload) => { // 接收玩家答對數與首次答對數。
    const player = players.get(socket.id); // 取得此連線的玩家資料。
    const score = scores.get(socket.id); // 取得此玩家的本局排行榜資料。
    if (!player || !score) { emitClientError(socket, '請先加入遊戲才能更新答題進度。'); return; } // 未加入遊戲的連線不得更新分數。
    if (!isRecord(payload) || !Number.isInteger(payload.correct) || !Number.isInteger(payload.firstCorrect) || payload.correct < 0 || payload.correct > 6 || payload.firstCorrect < 0 || payload.firstCorrect > payload.correct) { emitClientError(socket, '答題進度無效：答對題數需為 0 至 6，首次答對數不得超過答對數。'); return; } // 驗證兩種進度均為合理整數且位於範圍內。
    if (payload.correct < score.correct || payload.firstCorrect < score.firstCorrect) { emitClientError(socket, '答題進度不可倒退。'); return; } // 拒絕以較小分數覆寫已保存的進度。
    const changed = payload.correct !== score.correct || payload.firstCorrect !== score.firstCorrect; // 判斷排行榜資料是否實際改變。
    score.nickname = player.nickname; // 以伺服器已驗證的暱稱更新排行榜。
    score.characterId = player.characterId; // 以伺服器已驗證的角色編號更新排行榜。
    score.correct = payload.correct; // 保存已答對題數。
    score.firstCorrect = payload.firstCorrect; // 保存第一次作答即答對的題數。
    if (score.correct === 6 && !score.completed) { score.completed = true; score.completionOrder = nextCompletionOrder; score.elapsedMs = Math.max(0, Date.now() - score.startedAt); nextCompletionOrder += 1; } // 首次六題全對時使用伺服器時間記錄完成順序與個人用時。
    if (changed || score.completed) broadcastRank(); // 分數變動或玩家完成時廣播最新排行榜。
  }); // 結束答題進度事件處理。
  socket.on('reset', (payload) => { // 接收教師開啟新一局的重置事件。
    if (!isRecord(payload) || !validTeacherKey(payload.password)) { emitClientError(socket, '教師密碼錯誤或伺服器尚未設定 TEACHER_KEY。'); return; } // 未通過教師密碼驗證時拒絕重置。
    roundStartedAt = Date.now(); // 以伺服器時間重設本局開始時間。
    nextCompletionOrder = 1; // 將完成順序重新由第一名開始。
    scores.clear(); // 清空本局排行榜及所有完成紀錄。
    players.forEach((player, id) => scores.set(id, { nickname: player.nickname, characterId: player.characterId, correct: 0, firstCorrect: 0, completed: false, completionOrder: null, elapsedMs: null, startedAt: roundStartedAt })); // 為仍在線玩家建立新一局的零分與計時紀錄。
    io.emit('roundReset', { roundStartedAt }); // 通知所有玩家新一局已開始。
    broadcastRank(); // 廣播清空後的新排行榜。
  }); // 結束教師重置事件處理。
  socket.on('disconnect', () => { // 清理離線玩家的位置狀態。
    if (players.delete(socket.id)) io.emit('players', getPlayerSnapshot()); // 移除在線玩家並即時廣播更新後的位置清單。
  }); // 結束玩家離線事件處理。
}); // 結束 Socket.IO 連線事件註冊。

setInterval(() => io.emit('players', getPlayerSnapshot()), 100); // 每 0.1 秒向所有連線玩家廣播在線玩家位置。

httpServer.listen(port, '0.0.0.0', () => { // 在所有網路介面啟動多人遊戲伺服器。
  console.log(`多人遊戲伺服器已啟動：http://localhost:${port}`); // 顯示伺服器啟動網址與埠號。
}); // 結束 HTTP 伺服器啟動設定。
