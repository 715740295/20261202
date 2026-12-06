const sketch = (p) => { // 建立 p5.js 實例模式草圖作為互動主迴圈。
  let viewSize = 42; // 設定目前透視攝影機的視野角度，數值越小畫面越放大。
  p.setup = () => { // 初始化 p5 畫布與 Three.js 3D 場景。
    p.createCanvas(p.windowWidth, p.windowHeight); // 建立覆蓋視窗的透明互動畫布。
    p.pixelDensity(1); // 限制像素密度以維持不同螢幕上的渲染效能。
    p.textFont('sans-serif'); // 指定介面文字使用系統無襯線字型。
    Scene3D.init(document.body, viewSize); // 建立水面、平台、造景與透視攝影機。
  }; // 結束初始化程序。
  p.draw = () => { // 每個影格讀取控制輸入、更新 Three.js 場景並繪製介面。
    const horizontal = Number(p.keyIsDown(p.RIGHT_ARROW)) - Number(p.keyIsDown(p.LEFT_ARROW)); // 將左右方向鍵換算成畫面水平移動方向。
    const forward = Number(p.keyIsDown(p.UP_ARROW)) - Number(p.keyIsDown(p.DOWN_ARROW)); // 將上下方向鍵換算成畫面前後移動方向。
    const quizPanel = document.getElementById('quiz-panel'); // 取得考題面板以避免答題時誤移動玩家。
    const activeElement = document.activeElement; // 取得目前鍵盤焦點所在元素。
    const typingInControl = Boolean(activeElement && activeElement.matches('input, button, select, textarea, [contenteditable="true"]')); // 判斷玩家是否正在操作表單或考題選項。
    const movementBlocked = typingInControl || (quizPanel && !quizPanel.hidden); // 輸入表單或作答期間暫停方向鍵移動。
    Scene3D.setPlayerInput(movementBlocked ? 0 : horizontal, movementBlocked ? 0 : forward); // 將有效方向鍵輸入交給 3D 場景控制器。
    p.clear(); // 清除 p5 畫布並保留透明背景，讓下層 3D 畫面可見。
    Scene3D.render(); // 更新行人、玩家與集章狀態並繪製 Three.js 場景。
    drawStampLabels(p); // 使用 p5.js 在各集章點上方繪製可點擊的白色膠囊標籤。
    p.noStroke(); // 移除介面底板外框。
    p.fill(25, 55, 68, 190); // 設定半透明深色操作提示底板。
    p.rect(12, 10, 290, 170, 8); // 繪製圓角提示底板以提升文字對比。
    p.fill(255, 255, 255, 235); // 使用柔和白色繪製提示文字。
    p.textSize(15); // 設定操作提示的易讀字級。
    p.text('滾輪縮放．左鍵拖曳旋轉', 22, 32); // 顯示縮放與環視操作方式。
    p.fill(220, 239, 244, 235); // 使用淺藍白色顯示目前視野數值。
    p.textSize(12); // 設定數值提示字級。
    p.text(`viewSize：${viewSize}°`, 22, 53); // 顯示透視攝影機的目前視野角度。
    p.text(`俯仰角：${Math.round(Scene3D.getOrbitElevation())}°（上下拖曳）`, 22, 74); // 顯示目前俯仰角與可調整範圍提示。
    p.text('方向鍵移動．點擊步道前往', 22, 95); // 顯示玩家方向鍵與點擊移動方式。
    p.text('左鍵拖曳可旋轉鏡頭', 22, 116); // 提示玩家以左鍵拖曳控制攝影機。
    const stampStatus = Scene3D.getStampStatus(); // 取得目前的數學考題進度。
    p.text('答題進度', 22, 138); // 在左上角顯示數學考題進度標題。
    p.text(stampStatus.marks.map((mark, index) => `${index + 1} ${mark}`).join('   '), 22, 158); // 以勾號與叉號顯示五個地點的答題進度。
    if (stampStatus.completed) { p.fill(255, 229, 154, 245); p.text('🎉 全部答對！任務完成！', 22, 176); } // 五個地點都答對時顯示完成訊息。
  }; // 結束每影格繪製程序。
  p.mouseWheel = (event) => { // 使用滾輪改變透視攝影機的視野角度。
    viewSize = p.constrain(viewSize + event.delta * 0.025, 24, 68); // 限制縮放角度，避免過度放大或縮小。
    Scene3D.setViewSize(viewSize); // 將新的視野角度套用到 Three.js 攝影機。
    return false; // 阻止頁面隨滾輪上下捲動。
  }; // 結束滾輪事件處理。
  p.windowResized = () => { // 視窗尺寸改變時同步調整兩個畫布。
    p.resizeCanvas(p.windowWidth, p.windowHeight); // 調整 p5 透明操作畫布。
    Scene3D.resize(p.windowWidth, p.windowHeight); // 調整 Three.js 渲染器與攝影機長寬比。
  }; // 結束視窗尺寸更新程序。
  p.keyPressed = () => { // 阻止方向鍵操作時瀏覽器捲動頁面。
    if ([p.LEFT_ARROW, p.RIGHT_ARROW, p.UP_ARROW, p.DOWN_ARROW].includes(p.keyCode)) { return false; } // 只攔截方向鍵以保留其他鍵盤操作。
  }; // 結束鍵盤事件處理。
}; // 結束 p5.js 實例草圖定義。
new p5(sketch); // 建立 p5.js 實例並啟動主迴圈。

function drawStampLabels(p) { // 使用指定 p5.js 實例繪製集章點上方的白色膠囊標籤。
  const labels = Scene3D.getStampLabels(); // 取得已投影到畫面座標的集章標籤資料。
  p.push(); // 暫存 p5.js 繪圖狀態以免影響操作提示。
  p.rectMode(p.CENTER); // 讓膠囊標籤以中心座標定位。
  p.textAlign(p.CENTER, p.CENTER); // 將編號與地點名稱置中。
  p.textSize(12); // 設定標籤文字大小。
  labels.forEach((label) => { // 逐一繪製五個集章地點標籤。
    p.stroke(label.stamped ? '#3d9b59' : '#f28c28'); // 以綠色或橘色描繪標籤外框。
    p.strokeWeight(2); // 設定標籤外框粗細。
    p.fill(255, 255, 255, 245); // 將標籤膠囊填成白色。
    p.line(label.anchorX, label.anchorY, label.x, label.y + (label.y < label.anchorY ? 14 : -14)); // 用細線連接標籤與地面集章圈。
    p.rect(label.x, label.y, label.width, label.height, label.height / 2); // 畫出白色圓角膠囊標籤。
    p.noStroke(); // 移除標籤文字外框。
    p.fill(label.stamped ? '#26834b' : '#30464e'); // 以綠色或深灰色顯示標籤文字。
    p.text(label.label, label.x, label.y); // 繪製集章編號與地點名稱。
  }); // 結束所有集章標籤繪製。
  p.pop(); // 還原 p5.js 繪圖狀態。
} // 結束集章標籤繪製函式。
