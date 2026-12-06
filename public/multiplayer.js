const SERVER_URL = 'https://cfchen58.synology.me:3443'; // 設定老師全班共用的多人伺服器網址。
const ROOM_ID = '715740295.github.io'; // 使用這個 GitHub Pages 網域作為全班共用遊戲房間。
(() => { // 封裝遊戲頁面與老師官方 MP API 的整合程式。
  let joined = false; // 記錄本機玩家是否已成功加入共用伺服器。
  let localId = null; // 保存伺服器分配給本機玩家的識別碼。
  let lastMoveSentAt = 0; // 記錄上次傳送玩家位置的時間。
  const statusElement = document.getElementById('network-status'); // 取得多人連線狀態文字元素。
  const rankList = document.getElementById('rank-list'); // 取得排行榜清單元素。
  const chatList = document.getElementById('chat-list'); // 取得多人聊天訊息清單。
  const nicknameInput = document.getElementById('player-name'); // 取得玩家暱稱欄位。
  const characterInput = document.getElementById('character-id'); // 取得玩家角色編號欄位。
  const joinButton = document.getElementById('join-game'); // 取得多人連線按鈕。
  const chatForm = document.getElementById('chat-form'); // 取得多人聊天表單。
  const chatInput = document.getElementById('chat-input'); // 取得聊天訊息欄位。

  function setStatus(message) { // 更新多人連線狀態提示。
    if (statusElement) { statusElement.textContent = message; } // 狀態元素存在時顯示最新訊息。
  } // 結束連線狀態提示函式。

  function renderRank(rank) { // 將老師伺服器排行榜資料顯示在介面上。
    if (!Array.isArray(rank)) { return; } // 忽略格式錯誤的排行榜資料。
    rankList.replaceChildren(); // 清除舊的排行榜項目。
    rank.forEach((entry) => { // 逐一建立玩家排名項目。
      const item = document.createElement('li'); // 建立單一排名清單項目。
      const name = entry.name || entry.nickname || '玩家'; // 讀取官方排行榜可能使用的暱稱欄位。
      const correct = Number.isFinite(entry.n) ? entry.n : Number.isFinite(entry.correct) ? entry.correct : 0; // 讀取官方排行榜的答對題數。
      const firstTry = Number.isFinite(entry.firstTry) ? entry.firstTry : Number.isFinite(entry.firstCorrect) ? entry.firstCorrect : 0; // 讀取官方排行榜的首次答對題數。
      const completed = Boolean(entry.done || entry.completed); // 判斷玩家是否已完成全部題目。
      const result = completed ? `完成${Number.isFinite(entry.elapsedMs) ? `・${(entry.elapsedMs / 1000).toFixed(1)} 秒` : ''}` : `${correct} / 6 題・首次答對 ${firstTry}`; // 顯示完成狀態或答題進度。
      item.textContent = `${name} — ${result}`; // 以純文字呈現伺服器排行榜資料。
      rankList.appendChild(item); // 將玩家排名加入排行榜清單。
    }); // 結束排行榜項目建立。
  } // 結束排行榜顯示函式。

  function renderMessage(message, sender) { // 將官方聊天事件或自訂訊息加入聊天紀錄。
    const item = document.createElement('li'); // 建立單一聊天清單項目。
    if (message && typeof message === 'object' && typeof message.text === 'string') { item.textContent = `${message.sys ? '系統' : message.name || sender || '玩家'}：${message.text}`; } // 依官方聊天結構顯示名稱與訊息。
    else { item.textContent = `${sender || '訊息'}：${typeof message === 'string' ? message : JSON.stringify(message)}`; } // 以純文字顯示其他安全訊息內容。
    chatList.appendChild(item); // 將訊息加入聊天紀錄。
    while (chatList.children.length > 40) { chatList.firstElementChild.remove(); } // 限制畫面只保留最近四十則訊息。
    chatList.scrollTop = chatList.scrollHeight; // 自動捲動至最新訊息。
  } // 結束聊天訊息顯示函式。

  MP.on('status', (state, message) => { // 接收官方 MP API 的連線狀態。
    setStatus(message || state); // 顯示官方連線狀態與說明。
    if (state === 'online') { joined = true; joinButton.textContent = '已加入多人遊戲'; } // 伺服器確認在線時更新加入狀態。
    if (state === 'offline' || state === 'error') { joined = false; localId = null; Scene3D.setRemotePlayers([], null); joinButton.textContent = '重新連線'; } // 離線或錯誤時清除遠端玩家並允許重試。
  }); // 結束官方連線狀態監聽。

  MP.on('welcome', (info) => { // 接收官方 MP API 的加入成功資料。
    localId = info.id; // 保存本機玩家識別碼以排除自身遠端模型。
    joined = true; // 設定本機玩家已加入遊戲。
    const progress = Scene3D.getStampStatus(); // 讀取本機已完成的題目進度。
    MP.progress(progress.collected, progress.firstCorrect); // 透過官方 MP API 同步答對與首次答對數。
  }); // 結束加入成功事件監聽。

  MP.on('players', (players) => { // 接收官方 MP API 廣播的同房間玩家清單。
    if (!Array.isArray(players)) { return; } // 忽略格式錯誤的玩家資料。
    const snapshots = players.map((player) => ({ id: player.id, nickname: player.name, characterId: player.look, x: player.x, z: player.z, facing: player.r })); // 將官方玩家格式轉成場景角色格式。
    Scene3D.setRemotePlayers(snapshots, localId); // 更新場景中的其他在線玩家。
  }); // 結束在線玩家事件監聽。

  MP.on('rank', renderRank); // 使用官方 MP API 更新共用伺服器排行榜。
  MP.on('chat', renderMessage); // 使用官方 MP API 接收聊天室訊息。
  MP.on('status', (state, message) => { if (state === 'error' && message) { renderMessage({ sys: true, text: message }); } }); // 將伺服器錯誤或公告同步顯示於聊天紀錄。
  MP.onMessage('stamp-correct', (data, sender) => { renderMessage({ text: `答對了「${data && data.name ? data.name : '數學題'}」！` }, sender); }); // 接收其他玩家答對題目的自訂通知。
  MP.on('roundReset', () => { Scene3D.resetRound(); setStatus('老師已開啟新一局。'); }); // 收到新一局事件時重設本機答題狀態。

  joinButton.addEventListener('click', () => { // 點擊連線按鈕時加入老師的全班共用伺服器。
    const name = nicknameInput.value.trim(); // 讀取並清理玩家暱稱。
    const look = Number(characterInput.value); // 讀取官方 MP API 使用的角色外觀編號。
    const nameLength = [...name].length; // 以 Unicode 字元數計算暱稱長度。
    if (nameLength < 1 || nameLength > 12 || !Number.isInteger(look) || look < 0 || look > 5) { setStatus('暱稱需為 1 至 12 字，角色編號需為 0 至 5。'); return; } // 在連線前檢查暱稱與角色編號。
    joined = false; // 開始連線前清除先前的加入狀態。
    joinButton.textContent = '連線中…'; // 提示玩家目前正在連線。
    setStatus(`正在連線至 ${SERVER_URL}…`); // 顯示固定的共用伺服器網址。
    MP.connect(SERVER_URL, { name, look, room: ROOM_ID }); // 只透過老師官方 MP API 連線並加入對應 GitHub Pages 網址的共用房間。
  }); // 結束加入遊戲按鈕處理。

  chatForm.addEventListener('submit', (event) => { // 使用官方 MP API 傳送聊天訊息。
    event.preventDefault(); // 避免聊天表單重新載入頁面。
    if (!joined) { setStatus('請先加入多人遊戲再傳送聊天訊息。'); return; } // 未加入遊戲時明確提示。
    if (chatInput.value.trim()) { MP.chat(chatInput.value.trim()); chatInput.value = ''; chatInput.focus(); } // 傳送訊息後清空欄位並保留輸入焦點。
  }); // 結束聊天表單事件處理。

  window.setInterval(() => { // 定期將本機玩家座標同步至共用伺服器。
    const now = Date.now(); // 取得本機時間以限制位置封包頻率。
    if (!joined || now - lastMoveSentAt < 100) { return; } // 未加入或尚未到傳送時間時略過。
    const position = Scene3D.getPlayerState(); // 讀取角色目前的座標與面向。
    if (position) { MP.move(position.x, position.z, position.facing); lastMoveSentAt = now; } // 使用官方 MP.move 傳送玩家位置與面向。
  }, 50); // 每五十毫秒檢查一次並限制位置同步頻率為每秒十次。
})(); // 結束遊戲頁面多人連線整合。
