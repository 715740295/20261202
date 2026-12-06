const Scene3D = (() => { // 封裝 Three.js 場景建構與動畫，避免污染全域名稱。
  let scene; // 保存 Three.js 場景。
  let camera; // 保存透視攝影機。
  let renderer; // 保存 WebGL 渲染器。
  let inputCanvas; // 保存接收滾輪與攝影機拖曳事件的透明 p5 畫布。
  let clock; // 保存動畫計時器。
  let viewSize = 42; // 保存目前攝影機視野角度。
  let people = []; // 保存需要沿路徑移動的行人與腳踏車騎士。
  let remotePlayers = new Map(); // 保存其他 Socket.IO 玩家模型與其最新目標位置。
  let walkableSurfaces = []; // 保存可供玩家點擊移動的平台表面。
  let bridgeConnections = []; // 保存連接各島的橋梁通行資料。
  let obstacles = []; // 保存樹木、長椅與路燈的玩家碰撞範圍。
  let stamps = []; // 保存五個數學考題地點、地面圓圈與答題狀態。
  let activeQuestionStampId = null; // 保存目前顯示考題所屬的地點編號。
  let player = null; // 保存可由玩家自訂並控制的角色。
  let orbitYaw = Math.atan2(25, 32); // 保存攝影機繞場景的水平方位角。
  let orbitElevation = 35; // 保存攝影機相對水平面的俯仰角度。
  let orbitRadius = Math.hypot(25, 25, 32); // 保存攝影機環繞中心點的距離。
  let cameraFollowEnabled = false; // 記錄玩家開始移動後是否啟用攝影機跟隨。
  let isDragging = false; // 記錄左鍵是否正拖曳攝影機。
  let isPointerDown = false; // 記錄左鍵是否按住以區分點擊與拖曳。
  let pointerStart = { x: 0, y: 0 }; // 保存滑鼠按下的位置以辨別是否開始拖曳。
  let previousPointer = { x: 0, y: 0 }; // 保存上一個滑鼠位置以計算攝影機旋轉量。
  let raycaster = new THREE.Raycaster(); // 建立用於偵測玩家點擊目的地的射線。
  let cameraTarget = new THREE.Vector3(0, 0.55, 0); // 保存攝影機持續注視的場景中心。
  const platformSize = 11.6; // 設定三座方形浮台的邊長。
  const platformTop = 0.58; // 設定平台上表面的高度。
  const stampRadius = 0.82; // 設定玩家進入集章圓圈的觸發半徑。
  const playerRadius = 0.28; // 設定玩家在平台邊緣與障礙物上的碰撞半徑。
  const platformCenters = [{ x: -12, z: 7 }, { x: 12, z: 7 }, { x: 0, z: -13 }]; // 將三座平台排列成三角形。

  function material(color, roughness = 0.82, extra = {}) { // 建立具有平面質感的標準材質。
    return new THREE.MeshStandardMaterial({ color, roughness, flatShading: true, ...extra }); // 回傳低多邊形風格材質。
  } // 結束材質建立函式。

  function addMesh(parent, geometry, meshMaterial, position, castShadow = true) { // 建立網格並設定位置與陰影。
    const mesh = new THREE.Mesh(geometry, meshMaterial); // 建立 Three.js 網格物件。
    mesh.position.set(position[0], position[1], position[2]); // 設定網格在父物件中的位置。
    mesh.castShadow = castShadow; // 設定網格是否投射陰影。
    mesh.receiveShadow = true; // 讓網格表面可以接收柔和陰影。
    parent.add(mesh); // 將網格加入指定父物件。
    return mesh; // 回傳網格以便後續動畫或調整。
  } // 結束網格建立函式。

  function addTube(parent, start, end, radius, color) { // 以圓柱連接兩個座標，形成欄杆或車架。
    const from = new THREE.Vector3(start[0], start[1], start[2]); // 建立圓柱起點向量。
    const to = new THREE.Vector3(end[0], end[1], end[2]); // 建立圓柱終點向量。
    const direction = new THREE.Vector3().subVectors(to, from); // 計算圓柱的方向與長度。
    const geometry = new THREE.CylinderGeometry(radius, radius, direction.length(), 8); // 建立低邊數圓柱幾何。
    const mesh = addMesh(parent, geometry, material(color), [0, 0, 0]); // 建立圓柱網格。
    mesh.position.copy(from).add(to).multiplyScalar(0.5); // 將圓柱置於起點與終點的中間。
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize()); // 將圓柱旋轉至連接方向。
    return mesh; // 回傳圓柱網格。
  } // 結束圓柱連接函式。

  function makePlatform(centerX, index) { // 建立平台本體、斜紋側面與平台上的物件。
    const platform = new THREE.Group(); // 建立平台專屬群組。
    platform.position.set(centerX.x, 0, centerX.z); // 將平台群組移到指定水平位置與深度。
    scene.add(platform); // 將平台加入場景。
    addMesh(platform, new THREE.BoxGeometry(platformSize, 1.16, platformSize), material('#e8e4d8'), [0, 0, 0]); // 建立厚實的淺色方形浮台。
    const deck = addMesh(platform, new THREE.BoxGeometry(platformSize + 0.12, 0.15, platformSize + 0.12), material('#f7f1df'), [0, platformTop - 0.08, 0]); // 建立平台上方的淺色步道面。
    walkableSurfaces.push({ mesh: deck, islandIndex: index }); // 記錄步道表面供玩家點擊移動。
    addHazardStripes(platform); // 在平台四側加入黃黑斜條紋。
    if (index === 0) { // 為第一座平台配置綠色與紫色樹冠。
      makeTree(platform, -3.7, -3.5, 0); // 種植第一棵綠色低多邊形樹。
      makeTree(platform, 3.8, -3.4, 1); // 種植帶紫色與粉橘色樹冠的樹。
      makeTree(platform, -3.8, 3.5, 0); // 在平台另一側種植綠色樹。
      makeBench(platform, 1.8, 3.8, -0.5); // 放置面向步道的長椅。
      makeLamp(platform, 3.8, 1.6); // 在長椅旁放置暖光路燈。
      makeWalker(platform, [-2.7, 1.8], [2.4, 1.8], 0.78, 0.6, { shirtColor: '#e58a58', hairColor: '#493126', hat: true, backpack: false, pet: false }); // 在第一座平台加入一位往返散步的人。
      makeCyclist(platform, [-3.1, 0.1], [3.0, 0.1], 0.56, 1.4, { shirtColor: '#4d8db5', hairColor: '#392a22', hat: false, backpack: true, pet: false }); // 在第一座平台加入一位騎腳踏車的人。
    } // 結束第一座平台的配置。
    if (index === 1) { // 為中央平台配置樹木、休憩設施與路人。
      makeTree(platform, -3.8, -3.4, 1); // 種植帶彩色多面球體的樹。
      makeTree(platform, 3.7, -3.5, 0); // 種植綠色低多邊形樹。
      makeTree(platform, -3.8, 3.5, 0); // 種植第三棵綠色樹。
      makeBench(platform, 2.7, 3.5, -0.35); // 在平台南側放置木製長椅。
      makeLamp(platform, -1.6, 3.7); // 在步道旁放置低多邊形路燈。
      makeWalker(platform, [-2.7, 1.8], [2.4, 1.8], 0.82, 0, { shirtColor: '#e58a58', hairColor: '#493126', hat: false, backpack: true, pet: true }); // 建立背包並牽著寵物散步的人。
      makeCyclist(platform, [-3.1, 0.1], [3.0, 0.1], 0.58, 1.1, { shirtColor: '#4d8db5', hairColor: '#392a22', hat: true, backpack: false, pet: false }); // 建立戴帽騎腳踏車的人。
    } // 結束中央平台的配置。
    if (index === 2) { // 為第三座平台配置樹木、長椅與路人。
      makeTree(platform, -3.7, -3.5, 0); // 種植綠色低多邊形樹。
      makeTree(platform, 3.8, -3.4, 1); // 種植紫色與粉橘色樹冠的樹。
      makeTree(platform, 3.7, 3.5, 0); // 在平台後側種植綠色樹。
      makeBench(platform, -2.6, 3.7, 0.35); // 在平台邊緣放置長椅。
      makeLamp(platform, -3.8, 1.5); // 在長椅附近放置路燈。
      makeWalker(platform, [-2.8, 0.4], [2.8, 0.4], 0.7, 1.7, { shirtColor: '#e58a58', hairColor: '#b66b3e', hat: true, backpack: false, pet: false }); // 建立戴帽散步的人。
      makeCyclist(platform, [-2.8, -1.5], [2.9, -1.5], 0.52, 2.6, { shirtColor: '#4d8db5', hairColor: '#302a28', hat: false, backpack: true, pet: false }); // 建立背著小背包騎腳踏車的人。
    } // 結束第三座平台的配置。
    return platform; // 回傳建立完成的平台群組。
  } // 結束平台建立函式。

  function createStamps() { // 在三座島上建立五個數學選擇題地點。
    const definitions = [ // 定義每題地點與答錯後依序出現的數學題庫。
      { id: 1, islandIndex: 0, x: -1.6, z: -2, name: '林間小徑', questions: [{ prompt: '7 + 5 = ?', options: ['10', '11', '12', '13'], answer: 2 }, { prompt: '18 - 9 = ?', options: ['7', '8', '9', '10'], answer: 2 }, { prompt: '4 × 3 = ?', options: ['9', '12', '15', '16'], answer: 1 }, { prompt: '20 ÷ 4 = ?', options: ['4', '5', '6', '8'], answer: 1 }] }, // 為第一個地點準備四道基本運算題。
      { id: 2, islandIndex: 0, x: 0.1, z: 2.2, name: '日光長椅', questions: [{ prompt: '6 + 8 = ?', options: ['12', '13', '14', '15'], answer: 2 }, { prompt: '21 - 7 = ?', options: ['12', '13', '14', '15'], answer: 2 }, { prompt: '5 × 4 = ?', options: ['16', '18', '20', '24'], answer: 2 }, { prompt: '27 ÷ 3 = ?', options: ['6', '8', '9', '10'], answer: 2 }] }, // 為第二個地點準備四道基本運算題。
      { id: 3, islandIndex: 1, x: -1.6, z: -2, name: '望海步道', questions: [{ prompt: '9 + 6 = ?', options: ['13', '14', '15', '16'], answer: 2 }, { prompt: '25 - 8 = ?', options: ['15', '16', '17', '18'], answer: 2 }, { prompt: '7 × 3 = ?', options: ['18', '20', '21', '24'], answer: 2 }, { prompt: '32 ÷ 4 = ?', options: ['6', '7', '8', '9'], answer: 2 }] }, // 為第三個地點準備四道基本運算題。
      { id: 4, islandIndex: 1, x: 0.1, z: 2.2, name: '花園角落', questions: [{ prompt: '14 + 9 = ?', options: ['21', '22', '23', '24'], answer: 2 }, { prompt: '30 - 12 = ?', options: ['16', '17', '18', '20'], answer: 2 }, { prompt: '6 × 6 = ?', options: ['30', '32', '36', '42'], answer: 2 }, { prompt: '45 ÷ 5 = ?', options: ['7', '8', '9', '10'], answer: 2 }] }, // 為第四個地點準備四道基本運算題。
      { id: 5, islandIndex: 2, x: 0, z: 2.1, name: '橋畔觀景', questions: [{ prompt: '17 + 8 = ?', options: ['23', '24', '25', '26'], answer: 2 }, { prompt: '40 - 16 = ?', options: ['22', '23', '24', '25'], answer: 2 }, { prompt: '8 × 4 = ?', options: ['28', '30', '32', '36'], answer: 2 }, { prompt: '54 ÷ 6 = ?', options: ['7', '8', '9', '10'], answer: 2 }] } // 為第五個地點準備四道基本運算題。
    ]; // 結束五個集章點定義。
    stamps = definitions.map((definition) => { // 逐一建立空心地面圓圈與答題狀態。
      const center = platformCenters[definition.islandIndex]; // 取得考題所在的平台中心。
      const position = new THREE.Vector3(center.x + definition.x, platformTop, center.z + definition.z); // 將島內座標換算成場景世界座標。
      const group = new THREE.Group(); // 建立答題地點圓圈群組。
      group.position.copy(position); // 將圓圈放在平台表面。
      scene.add(group); // 將地點圓圈加入場景。
      const diskMaterial = new THREE.MeshBasicMaterial({ color: '#f28c28', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }); // 建立答對後顯示的實心橘色圓面材質。
      const ringMaterial = new THREE.MeshBasicMaterial({ color: '#ef861f', transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide }); // 建立未答題時可見的空心橘色圓環材質。
      const disk = new THREE.Mesh(new THREE.CircleGeometry(stampRadius, 32), diskMaterial); // 建立答對後填滿的橘色圓面。
      disk.rotation.x = -Math.PI / 2; // 將圓面旋轉成水平地面。
      disk.position.y = 0.012; // 將圓面稍微抬高避免與地面重疊閃爍。
      const ring = new THREE.Mesh(new THREE.RingGeometry(stampRadius - 0.13, stampRadius, 32), ringMaterial); // 建立橘色空心圓圈外框。
      ring.rotation.x = -Math.PI / 2; // 將圓環旋轉成水平地面。
      ring.position.y = 0.02; // 將圓環置於平台表面上方。
      group.add(disk, ring); // 將圓面與圓環加入答題地點群組。
      return { ...definition, position, group, diskMaterial, ringMaterial, stamped: false, incorrect: false, firstTryCorrect: false, questionIndex: 0, inside: false, questionVisible: false }; // 保存答題進度與地點狀態。
    }); // 結束五個考題地點建立。
  } // 結束集章點建立函式。

  function addHazardStripes(platform) { // 在方形平台側面繪製規律的黃黑斜紋。
    const stripeWidth = 0.48; // 設定每道斜紋的寬度。
    const stripeGeometry = new THREE.PlaneGeometry(stripeWidth, 0.96); // 建立可旋轉的平面斜紋幾何。
    const stripeMaterials = [material('#f5c637', 0.72, { side: THREE.DoubleSide }), material('#252d33', 0.86, { side: THREE.DoubleSide })]; // 建立黃色與黑色斜紋材質。
    const count = 25; // 設定每一側斜紋的數量。
    for (let side = 0; side < 4; side += 1) { // 逐一處理平台的四個側面。
      for (let i = 0; i < count; i += 1) { // 沿側面排列交錯色彩的斜紋。
        const offset = -platformSize / 2 + 0.24 + i * (platformSize - 0.48) / (count - 1); // 計算斜紋沿邊的位置。
        const stripe = new THREE.Mesh(stripeGeometry, stripeMaterials[i % 2]); // 建立一片黃黑相間的斜紋。
        stripe.position.y = -0.02; // 將斜紋置於平台厚度的中央。
        stripe.rotation.z = -0.48; // 將直向長方形旋轉成斜線。
        if (side === 0) { stripe.position.set(offset, -0.02, platformSize / 2 + 0.012); } // 設定平台前側斜紋位置。
        if (side === 1) { stripe.position.set(offset, -0.02, -platformSize / 2 - 0.012); stripe.rotation.y = Math.PI; } // 設定平台後側斜紋位置。
        if (side === 2) { stripe.position.set(platformSize / 2 + 0.012, -0.02, offset); stripe.rotation.y = Math.PI / 2; stripe.rotation.z = -0.48; } // 設定平台右側斜紋位置。
        if (side === 3) { stripe.position.set(-platformSize / 2 - 0.012, -0.02, offset); stripe.rotation.y = -Math.PI / 2; stripe.rotation.z = -0.48; } // 設定平台左側斜紋位置。
        stripe.castShadow = false; // 避免薄斜紋產生不必要的陰影雜訊。
        stripe.receiveShadow = true; // 讓斜紋接收環境陰影。
        platform.add(stripe); // 將斜紋加入平台群組。
      } // 結束單一側面的斜紋排列。
    } // 結束四側斜紋排列。
  } // 結束平台斜紋建立函式。

  function makeTree(parent, x, z, colorful) { // 使用圓柱樹幹與五顆多面球體建立低多邊形樹。
    const tree = new THREE.Group(); // 建立樹木群組。
    tree.position.set(x, platformTop, z); // 將樹木根部放在平台表面。
    parent.add(tree); // 將樹木加入所在平台。
    obstacles.push({ x: parent.position.x + x, z: parent.position.z + z, radius: 0.48 }); // 設定樹幹的玩家碰撞範圍。
    addMesh(tree, new THREE.CylinderGeometry(0.2, 0.29, 1.65, 7), material('#81583b'), [0, 0.82, 0]); // 使用低邊數圓柱建立樹幹。
    const crowns = [ // 定義五顆大小、位置與顏色各異的多面樹冠。
      { radius: 0.86, position: [-0.48, 1.72, 0.02], green: '#3e9765', accent: '#9a76c2' }, // 定義第一顆較大的樹冠。
      { radius: 0.72, position: [0.42, 1.9, -0.12], green: '#55aa70', accent: '#f0a27d' }, // 定義第二顆樹冠。
      { radius: 0.67, position: [0, 2.48, 0.06], green: '#34895b', accent: '#b88bd1' }, // 定義第三顆樹冠。
      { radius: 0.58, position: [-0.48, 2.75, -0.12], green: '#62b879', accent: '#efb08c' }, // 定義第四顆樹冠。
      { radius: 0.52, position: [0.46, 2.92, 0.16], green: '#438e62', accent: '#9870bb' } // 定義第五顆較小的樹冠。
    ]; // 結束樹冠資料定義。
    crowns.forEach((crown, index) => { // 逐一建立五顆不同大小的低多邊形樹冠。
      const color = colorful && index < 2 ? crown.accent : crown.green; // 讓同一棵彩色樹同時包含綠色、紫色與粉橘色樹冠。
      const geometry = new THREE.IcosahedronGeometry(crown.radius, 0); // 建立低面數多面球體。
      const crownMesh = addMesh(tree, geometry, material(color), crown.position); // 將多面球體放在枝幹周圍。
      crownMesh.rotation.set(index * 0.31, index * 0.47, index * 0.19); // 微調每顆球體的角度以呈現自然輪廓。
    }); // 結束五顆樹冠建立程序。
  } // 結束樹木建立函式。

  function makeBench(parent, x, z, rotation) { // 使用方塊組合出低多邊形木製長椅。
    const bench = new THREE.Group(); // 建立長椅群組。
    bench.position.set(x, platformTop, z); // 將長椅放在平台表面。
    bench.rotation.y = rotation; // 調整長椅面向。
    parent.add(bench); // 將長椅加入所在平台。
    obstacles.push({ x: parent.position.x + x, z: parent.position.z + z, radius: 1.02 }); // 設定長椅的玩家碰撞範圍。
    const wood = material('#b77a4b'); // 建立暖棕色木材材質。
    const darkWood = material('#70513d'); // 建立深棕色椅腳材質。
    addMesh(bench, new THREE.BoxGeometry(1.75, 0.16, 0.48), wood, [0, 0.66, 0]); // 建立長椅座面。
    addMesh(bench, new THREE.BoxGeometry(1.75, 0.58, 0.14), wood, [0, 1.02, -0.2]); // 建立長椅靠背。
    [-0.65, 0.65].forEach((side) => { // 在椅面兩側安裝支架。
      addMesh(bench, new THREE.BoxGeometry(0.14, 0.62, 0.16), darkWood, [side, 0.36, 0]); // 建立長椅垂直椅腳。
      addMesh(bench, new THREE.BoxGeometry(0.14, 0.14, 0.66), darkWood, [side, 0.19, 0]); // 建立長椅橫向底座。
    }); // 結束長椅支架建立程序。
  } // 結束長椅建立函式。

  function makeLamp(parent, x, z) { // 使用圓柱、方塊與多面球體組合出路燈。
    const lamp = new THREE.Group(); // 建立路燈群組。
    lamp.position.set(x, platformTop, z); // 將路燈底部放在平台表面。
    parent.add(lamp); // 將路燈加入所在平台。
    obstacles.push({ x: parent.position.x + x, z: parent.position.z + z, radius: 0.36 }); // 設定路燈柱的玩家碰撞範圍。
    addMesh(lamp, new THREE.CylinderGeometry(0.07, 0.12, 2.45, 7), material('#485963'), [0, 1.23, 0]); // 建立深灰色路燈柱。
    addMesh(lamp, new THREE.BoxGeometry(0.68, 0.12, 0.12), material('#485963'), [0.25, 2.39, 0]); // 建立向外延伸的燈臂。
    addMesh(lamp, new THREE.IcosahedronGeometry(0.27, 0), material('#ffd77a', 0.35, { emissive: '#d89435', emissiveIntensity: 0.35 }), [0.52, 2.22, 0]); // 建立暖黃色多面燈罩。
    const glow = new THREE.PointLight('#ffd78a', 0.42, 5, 2); // 建立柔和暖色局部光源。
    glow.position.set(0.52, 2.18, 0); // 將路燈光源放在燈罩內。
    lamp.add(glow); // 將局部光源加入路燈群組。
  } // 結束路燈建立函式。

  function makeBridge(startCenter, endCenter, startIsland, endIsland) { // 建立兩座平台之間帶有黃色欄杆的橋。
    const bridge = new THREE.Group(); // 建立橋梁群組。
    const direction = new THREE.Vector2(endCenter.x - startCenter.x, endCenter.z - startCenter.z).normalize(); // 計算兩座平台中心之間的方向。
    const edgeDistance = platformSize / (2 * Math.max(Math.abs(direction.x), Math.abs(direction.y))); // 計算方形平台沿該方向的邊界距離。
    const centerDistance = Math.hypot(endCenter.x - startCenter.x, endCenter.z - startCenter.z); // 計算兩座平台中心之間的距離。
    const bridgeLength = centerDistance - edgeDistance * 2; // 計算兩座平台邊緣之間的橋梁長度。
    const startX = startCenter.x + direction.x * edgeDistance; // 計算橋梁在起始平台邊緣的水平位置。
    const startZ = startCenter.z + direction.y * edgeDistance; // 計算橋梁在起始平台邊緣的深度位置。
    bridge.position.set(startX, 0, startZ); // 將橋梁起點放在起始平台邊緣。
    bridge.rotation.y = -Math.atan2(direction.y, direction.x); // 旋轉橋梁使其指向相鄰平台。
    scene.add(bridge); // 將橋梁加入場景。
    addMesh(bridge, new THREE.BoxGeometry(bridgeLength + 0.18, 0.22, 2.25), material('#d8cbb1'), [bridgeLength / 2, platformTop - 0.08, 0]); // 建立跨越水面的橋面。
    bridgeConnections.push({ startIsland, endIsland, startPoint: new THREE.Vector3(startX, platformTop, startZ), endPoint: new THREE.Vector3(startX + direction.x * bridgeLength, platformTop, startZ + direction.y * bridgeLength), direction: new THREE.Vector3(direction.x, 0, direction.y), length: bridgeLength, halfWidth: 1.125 }); // 保存橋梁位置與寬度供路徑及碰撞判斷。
    const railColor = '#f2c532'; // 設定欄杆使用明亮黃色。
    [-0.98, 0.98].forEach((sideZ) => { // 在橋面兩側設置護欄。
      addTube(bridge, [0, platformTop + 0.72, sideZ], [bridgeLength, platformTop + 0.72, sideZ], 0.075, railColor); // 建立黃色上層欄杆。
      [0.12, bridgeLength / 2, bridgeLength - 0.12].forEach((postX) => { // 在橋梁兩端與中央支撐護欄。
        addMesh(bridge, new THREE.CylinderGeometry(0.055, 0.075, 0.72, 7), material(railColor), [postX, platformTop + 0.36, sideZ]); // 建立黃色欄杆立柱。
      }); // 結束單側欄杆立柱建立程序。
    }); // 結束兩側護欄建立程序。
  } // 結束橋梁建立函式。

  function makePerson(parent, appearance, cyclist) { // 以球形頭部、膠囊軀幹及可活動關節建立人物。
    const person = new THREE.Group(); // 建立人物群組。
    parent.add(person); // 將人物加入平台群組。
    const shirt = material(appearance.shirtColor); // 依人物設定建立上衣材質。
    const skin = material('#e8b38f'); // 建立人物膚色材質。
    const trousers = material('#344c65'); // 建立人物褲子材質。
    const torsoY = cyclist ? 1.24 : 1.08; // 設定騎士與步行者的軀幹高度。
    const headY = torsoY + 0.58; // 依頭身比例將頭部中心放在軀幹上方。
    const capsule = (radius, length) => new THREE.CapsuleGeometry(radius, length, 3, 7); // 建立低多邊形膠囊造型幾何。
    addMesh(person, capsule(0.24, 0.27), shirt, [0, torsoY, 0]); // 以總高0.75的膠囊作為身體，頭身高比例為1比1.5。
    addMesh(person, new THREE.SphereGeometry(0.25, 10, 8), skin, [0, headY, 0]); // 以球體建立人物頭部。
    const hair = addMesh(person, new THREE.SphereGeometry(0.235, 9, 6), material(appearance.hairColor), [-0.025, headY + 0.105, 0]); // 以頭髮顏色製作低多邊形髮頂。
    hair.scale.set(1, 0.56, 1); // 將頭髮球壓成自然覆蓋頭頂的髮型。
    if (appearance.hat) { // 依外觀設定選擇是否替人物戴帽。
      addMesh(person, new THREE.CylinderGeometry(0.33, 0.33, 0.065, 9), material('#e0b84f'), [0, headY + 0.205, 0]); // 建立帽子的圓形帽沿。
      addMesh(person, new THREE.CylinderGeometry(0.22, 0.26, 0.22, 8), material('#e0b84f'), [-0.025, headY + 0.33, 0]); // 建立帽子的低多邊形帽冠。
    } // 結束帽子外觀設定。
    if (appearance.backpack) { // 依外觀設定選擇是否加上背包。
      addMesh(person, new THREE.BoxGeometry(0.23, 0.48, 0.4), material('#8d5b42'), [-0.29, torsoY + 0.015, 0]); // 將背包放在人物軀幹後方。
      [-0.15, 0.15].forEach((side) => addMesh(person, capsule(0.035, 0.19), material('#b67c56'), [-0.12, torsoY + 0.05, side])); // 加上背包的肩帶細節。
    } // 結束背包外觀設定。
    const limbs = []; // 保存四肢關節群組以供步態動畫使用。
    for (let side = -1; side <= 1; side += 2) { // 分別建立人物左右兩側的四肢。
      const shoulder = new THREE.Group(); // 建立可旋轉的肩關節群組。
      shoulder.position.set(0, torsoY + 0.22, side * 0.25); // 將肩關節放在身體兩側。
      person.add(shoulder); // 將肩關節接到人物身體。
      addMesh(shoulder, new THREE.SphereGeometry(0.09, 7, 6), shirt, [0, 0, 0]); // 用球體呈現肩關節。
      addMesh(shoulder, capsule(0.075, 0.2), shirt, [0, -0.18, 0]); // 用膠囊建立上臂。
      const elbow = new THREE.Group(); // 建立可旋轉的肘關節群組。
      elbow.position.y = -0.35; // 將肘關節接在上臂末端。
      shoulder.add(elbow); // 將肘關節接到肩關節群組。
      addMesh(elbow, new THREE.SphereGeometry(0.071, 7, 6), shirt, [0, 0, 0]); // 用球體呈現肘關節。
      addMesh(elbow, capsule(0.064, 0.16), shirt, [0, -0.14, 0]); // 用膠囊建立前臂。
      addMesh(elbow, capsule(0.055, 0.075), skin, [0, -0.31, 0]); // 用小膠囊建立手掌。
      if (cyclist) { shoulder.rotation.z = 0.8; elbow.rotation.z = -0.3; } // 讓騎士雙手自然向前伸向車把。
      const hip = new THREE.Group(); // 建立可旋轉的髖關節群組。
      hip.position.set(0, cyclist ? 1.08 : 0.77, side * 0.13); // 將髖關節放在身體下方並配合騎乘坐姿。
      person.add(hip); // 將髖關節接到人物身體。
      addMesh(hip, new THREE.SphereGeometry(0.09, 7, 6), trousers, [0, 0, 0]); // 用球體呈現髖關節。
      addMesh(hip, capsule(0.085, 0.24), trousers, [0, -0.18, 0]); // 用膠囊建立大腿。
      const knee = new THREE.Group(); // 建立可旋轉的膝關節群組。
      knee.position.y = cyclist ? -0.32 : -0.38; // 將膝關節接在大腿末端並配合騎乘腿長。
      hip.add(knee); // 將膝關節接到髖關節群組。
      addMesh(knee, new THREE.SphereGeometry(0.078, 7, 6), trousers, [0, 0, 0]); // 用球體呈現膝關節。
      addMesh(knee, capsule(0.07, 0.19), trousers, [0, -0.15, 0]); // 用膠囊建立小腿。
      const foot = addMesh(knee, capsule(0.055, 0.12), material('#d8cbb1'), [0.09, cyclist ? -0.25 : -0.31, 0]); // 用膠囊建立腳掌。
      foot.rotation.z = Math.PI / 2; // 將腳掌膠囊轉成朝前的水平姿勢。
      limbs.push({ shoulder, elbow, hip, knee, side }); // 保存肩、肘、髖、膝關節以便動畫更新。
    } // 結束人物四肢建立程序。
    if (appearance.pet) { makePet(person); } // 依外觀設定選擇是否加入牽繩寵物。
    if (cyclist) { // 為騎士加上腳踏車與騎乘姿勢。
      makeBicycle(person); // 在人物下方建立低多邊形腳踏車。
      person.position.y = 0; // 讓腳踏車輪子與平台表面對齊。
    } // 結束騎士模型配置。
    return { group: person, limbs }; // 回傳人物群組與可動四肢參照。
  } // 結束人物建立函式。

  function makePet(parent) { // 建立陪伴行人的低多邊形小狗與牽繩。
    const fur = material('#c38a58'); // 建立溫暖棕色寵物毛皮材質。
    const pet = new THREE.Group(); // 建立獨立的寵物模型群組。
    pet.position.set(-0.15, 0, 0.78); // 將寵物放在主人身側。
    parent.add(pet); // 將寵物加入主人群組以保持同行。
    const body = addMesh(pet, new THREE.CapsuleGeometry(0.12, 0.25, 3, 7), fur, [0, 0.28, 0]); // 用膠囊建立小狗身體。
    body.rotation.z = Math.PI / 2; // 將小狗身體膠囊轉成橫向。
    addMesh(pet, new THREE.SphereGeometry(0.15, 8, 6), fur, [0.18, 0.38, 0]); // 用球體建立小狗頭部。
    addMesh(pet, new THREE.SphereGeometry(0.065, 6, 5), fur, [0.12, 0.51, -0.11]); // 建立小狗的一側耳朵。
    addMesh(pet, new THREE.SphereGeometry(0.065, 6, 5), fur, [0.12, 0.51, 0.11]); // 建立小狗另一側耳朵。
    addMesh(pet, new THREE.SphereGeometry(0.025, 6, 5), material('#342b26'), [0.29, 0.42, -0.08]); // 加上小狗的一側眼睛。
    addMesh(pet, new THREE.SphereGeometry(0.025, 6, 5), material('#342b26'), [0.29, 0.42, 0.08]); // 加上小狗另一側眼睛。
    addMesh(pet, new THREE.SphereGeometry(0.045, 6, 5), material('#342b26'), [0.33, 0.35, 0]); // 加上小狗鼻子讓寵物輪廓更清楚。
    [-0.12, 0.12].forEach((side) => { // 在小狗身體下方建立四隻短腿。
      [-0.075, 0.075].forEach((depth) => addMesh(pet, new THREE.CapsuleGeometry(0.035, 0.09, 2, 6), fur, [side, 0.1, depth])); // 用細膠囊組成寵物腿。
    }); // 結束小狗四肢建立程序。
    addTube(pet, [-0.16, 0.36, 0], [-0.34, 0.54, 0], 0.045, '#c38a58'); // 用膠囊形圓柱補上翹起的尾巴。
    addTube(parent, [-0.08, 1.06, 0.28], [-0.15, 0.4, 0.78], 0.012, '#d6c6a9'); // 以細圓柱牽繩連接主人與寵物。
  } // 結束寵物建立函式。

  function readPlayerSettings() { // 從設定面板讀取玩家暱稱與角色外觀。
    const getValue = (id) => document.getElementById(id).value; // 依控制項識別碼取得文字或色彩設定。
    const isChecked = (id) => document.getElementById(id).checked; // 依控制項識別碼取得勾選設定。
    return { nickname: getValue('player-name').trim() || '玩家', shirtColor: getValue('player-shirt'), hairColor: getValue('player-hair'), hat: isChecked('player-hat'), backpack: isChecked('player-backpack'), pet: isChecked('player-pet') }; // 回傳完整的玩家設定。
  } // 結束玩家設定讀取函式。

  function createPlayer() { // 建立可在三座島之間移動的玩家角色。
    const initialCenter = platformCenters[0]; // 讓玩家從第一座島開始遊戲。
    player = { group: new THREE.Group(), model: null, limbs: [], nameSprite: null, settings: readPlayerSettings(), islandIndex: 0, targetIsland: 0, waypoints: [], waypointIndex: 0, moving: false, isWalking: false, input: { horizontal: 0, forward: 0 }, queuedDestination: null }; // 初始化玩家模型、路線、方向鍵與外觀狀態。
    player.group.position.set(initialCenter.x, platformTop, initialCenter.z - 2.4); // 將玩家放在第一座島的開放步道。
    scene.add(player.group); // 將玩家角色加入 3D 場景。
    refreshPlayerAppearance(); // 依目前設定建立玩家模型。
    refreshPlayerNameplate(); // 在玩家頭頂顯示暱稱標籤。
  } // 結束玩家角色建立函式。

  function disposeModel(root) { // 釋放替換玩家外觀時不再使用的模型資源。
    const geometries = new Set(); // 收集模型使用的幾何以避免重複釋放。
    const materials = new Set(); // 收集模型使用的材質以避免重複釋放。
    root.traverse((object) => { // 逐一掃描模型內的網格資源。
      if (object.geometry) { geometries.add(object.geometry); } // 記錄網格幾何。
      if (object.material) { (Array.isArray(object.material) ? object.material : [object.material]).forEach((item) => materials.add(item)); } // 記錄單一或多重材質。
    }); // 結束模型資源掃描。
    geometries.forEach((geometry) => geometry.dispose()); // 釋放已替換的幾何資源。
    materials.forEach((item) => item.dispose()); // 釋放已替換的材質資源。
  } // 結束玩家模型資源釋放函式。

  function refreshPlayerAppearance() { // 依面板設定重建玩家衣著、頭髮與配件。
    if (!player) { return; } // 玩家尚未建立時略過外觀更新。
    if (player.model) { player.group.remove(player.model); disposeModel(player.model); } // 移除舊人物模型並釋放其資源。
    const model = makePerson(player.group, player.settings, false); // 依最新設定建立玩家身體與配件。
    player.model = model.group; // 保存玩家模型群組。
    player.limbs = model.limbs; // 保存玩家可動關節。
  } // 結束玩家外觀更新函式。

  function refreshPlayerNameplate() { // 以 Canvas 貼圖更新玩家頭頂暱稱。
    if (!player) { return; } // 玩家尚未建立時略過暱稱更新。
    if (player.nameSprite) { player.group.remove(player.nameSprite); player.nameSprite.material.map.dispose(); player.nameSprite.material.dispose(); } // 釋放舊暱稱貼圖與材質。
    const labelCanvas = document.createElement('canvas'); // 建立用來繪製暱稱的離屏畫布。
    labelCanvas.width = 320; // 設定暱稱畫布寬度。
    labelCanvas.height = 80; // 設定暱稱畫布高度。
    const context = labelCanvas.getContext('2d'); // 取得 2D 繪圖環境。
    context.fillStyle = 'rgba(25, 55, 68, 0.88)'; // 設定暱稱底板的深色背景。
    context.beginPath(); // 開始繪製圓角暱稱底板。
    context.roundRect(8, 8, 304, 64, 18); // 畫出圓角底板以提升文字辨識度。
    context.fill(); // 填滿暱稱底板。
    context.fillStyle = '#ffffff'; // 將暱稱文字設為白色。
    context.textAlign = 'center'; // 將暱稱水平置中。
    context.textBaseline = 'middle'; // 將暱稱垂直置中。
    context.font = 'bold 32px sans-serif'; // 設定暱稱字型與大小。
    context.fillText(player.settings.nickname, 160, 40, 280); // 將玩家輸入的暱稱繪製在底板上。
    const texture = new THREE.CanvasTexture(labelCanvas); // 將暱稱畫布轉成 Three.js 貼圖。
    texture.colorSpace = THREE.SRGBColorSpace; // 讓暱稱貼圖以正確色彩空間顯示。
    const labelMaterial = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }); // 建立始終清楚可見的暱稱材質。
    player.nameSprite = new THREE.Sprite(labelMaterial); // 建立面向攝影機的暱稱精靈。
    player.nameSprite.position.set(0, 2.28, 0); // 將暱稱放在玩家頭頂上方。
    player.nameSprite.scale.set(2.2, 0.55, 1); // 設定暱稱標籤的場景尺寸。
    player.nameSprite.renderOrder = 10; // 讓暱稱優先於一般場景物件繪製。
    player.group.add(player.nameSprite); // 將暱稱標籤附加到玩家角色。
  } // 結束玩家暱稱更新函式。

  function createNameSprite(nickname) { // 建立多人角色頭頂的暱稱精靈。
    const labelCanvas = document.createElement('canvas'); // 建立繪製暱稱使用的離屏畫布。
    labelCanvas.width = 320; // 設定暱稱畫布寬度。
    labelCanvas.height = 80; // 設定暱稱畫布高度。
    const context = labelCanvas.getContext('2d'); // 取得離屏畫布的 2D 繪圖環境。
    context.fillStyle = 'rgba(25, 55, 68, 0.88)'; // 設定暱稱底板的深色背景。
    context.beginPath(); // 開始繪製圓角暱稱底板。
    context.roundRect(8, 8, 304, 64, 18); // 畫出圓角底板以提升文字辨識度。
    context.fill(); // 填滿暱稱底板。
    context.fillStyle = '#ffffff'; // 將暱稱文字設為白色。
    context.textAlign = 'center'; // 將暱稱水平置中。
    context.textBaseline = 'middle'; // 將暱稱垂直置中。
    context.font = 'bold 32px sans-serif'; // 設定暱稱字型與大小。
    context.fillText(nickname, 160, 40, 280); // 將玩家暱稱繪製於底板上。
    const texture = new THREE.CanvasTexture(labelCanvas); // 將暱稱畫布轉成 Three.js 貼圖。
    texture.colorSpace = THREE.SRGBColorSpace; // 讓暱稱貼圖以正確色彩空間顯示。
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false })); // 建立始終清楚可見的暱稱精靈。
    sprite.position.set(0, 2.28, 0); // 將暱稱放在角色頭頂上方。
    sprite.scale.set(2.2, 0.55, 1); // 設定暱稱標籤的場景尺寸。
    sprite.renderOrder = 10; // 讓暱稱優先於一般場景物件繪製。
    return sprite; // 回傳可附加到角色的暱稱精靈。
  } // 結束多人玩家暱稱精靈建立函式。

  function setRemotePlayers(snapshots, localId) { // 依伺服器狀態建立、更新並移除其他在線玩家。
    if (!scene || !Array.isArray(snapshots)) { return; } // 場景未初始化或資料型別錯誤時不更新角色。
    const received = new Set(); // 記錄本次伺服器快照中仍在線的玩家識別碼。
    const shirtColors = ['#e76f51', '#4d8db5', '#71a879', '#a276b5', '#e4a948', '#4d9f9b']; // 依伺服器角色編號選擇玩家上衣色彩。
    snapshots.forEach((snapshot) => { // 逐一處理伺服器回傳的在線玩家。
      if (!snapshot || typeof snapshot.id !== 'string' || snapshot.id === localId || !Number.isFinite(snapshot.x) || !Number.isFinite(snapshot.z) || !Number.isFinite(snapshot.facing)) { return; } // 忽略本機玩家與無效位置資料。
      received.add(snapshot.id); // 標記此玩家仍在線。
      let remote = remotePlayers.get(snapshot.id); // 查詢是否已有對應的場景角色。
      if (!remote) { // 首次看到此玩家時建立其角色模型。
        const group = new THREE.Group(); // 建立遠端玩家根群組。
        const appearance = { shirtColor: shirtColors[snapshot.characterId] || shirtColors[0], hairColor: '#392a22', hat: snapshot.characterId % 2 === 0, backpack: false, pet: false }; // 依伺服器角色編號建立穩定外觀。
        const model = makePerson(group, appearance, false); // 建立低多邊形遠端玩家角色。
        group.add(createNameSprite(snapshot.nickname)); // 將伺服器暱稱顯示在角色頭頂。
        scene.add(group); // 將遠端玩家加入場景。
        remote = { group, model: model.group, limbs: model.limbs, target: new THREE.Vector3(snapshot.x, platformTop, snapshot.z), nickname: snapshot.nickname }; // 保存角色模型與位置目標。
        remotePlayers.set(snapshot.id, remote); // 記錄新建立的遠端玩家。
      } // 結束首次建立玩家模型。
      if (remote.nickname !== snapshot.nickname) { // 伺服器暱稱變更時更新頭頂標籤。
        const oldSprite = remote.group.children.find((child) => child.isSprite); // 找出舊暱稱精靈。
        if (oldSprite) { remote.group.remove(oldSprite); oldSprite.material.map.dispose(); oldSprite.material.dispose(); } // 釋放舊暱稱貼圖與材質。
        remote.group.add(createNameSprite(snapshot.nickname)); // 顯示更新後的暱稱。
        remote.nickname = snapshot.nickname; // 保存最新暱稱避免重複更新。
      } // 結束暱稱同步。
      remote.target.set(snapshot.x, platformTop, snapshot.z); // 更新此玩家的平滑移動目標。
      remote.group.rotation.y = snapshot.facing; // 同步玩家面向角度。
    }); // 結束在線玩家同步。
    remotePlayers.forEach((remote, id) => { // 移除伺服器快照中已離線的玩家。
      if (!received.has(id)) { const nameSprite = remote.group.children.find((child) => child.isSprite); if (nameSprite) { nameSprite.material.map.dispose(); nameSprite.material.dispose(); } scene.remove(remote.group); disposeModel(remote.model); remotePlayers.delete(id); } // 從場景移除離線角色並釋放其模型與暱稱資源。
    }); // 結束離線玩家清理。
  } // 結束遠端玩家同步函式。

  function getPlayerState() { // 取得本機玩家目前可同步至伺服器的位置與面向。
    if (!player) { return null; } // 玩家尚未建立時回傳明確的空狀態。
    return { x: player.group.position.x, z: player.group.position.z, facing: player.group.rotation.y }; // 只傳送伺服器要求的座標與面向。
  } // 結束本機玩家狀態查詢函式。

  function getPlayerNickname() { // 取得本機玩家目前設定的暱稱。
    return player ? player.settings.nickname : ''; // 玩家建立後回傳暱稱，否則回傳空字串。
  } // 結束本機玩家暱稱查詢函式。

  function updatePlayerSettings() { // 讀取面板變更並即時更新玩家外觀與暱稱。
    player.settings = readPlayerSettings(); // 讀取目前表單中的玩家設定。
    refreshPlayerAppearance(); // 套用新的上衣、頭髮與配件設定。
    refreshPlayerNameplate(); // 套用玩家的新暱稱。
  } // 結束玩家設定更新函式。

  function bindPlayerControls() { // 將設定表單事件連結至玩家角色更新。
    ['player-name', 'player-shirt', 'player-hair', 'player-hat', 'player-backpack', 'player-pet'].forEach((id) => { // 逐一監聽玩家設定欄位。
      const control = document.getElementById(id); // 取得目前玩家設定控制項。
      control.addEventListener(control.type === 'checkbox' ? 'change' : 'input', updatePlayerSettings); // 依控制項類型即時更新玩家外觀。
    }); // 結束所有設定欄位事件連結。
  } // 結束玩家設定面板連結函式。

  function makeBicycle(parent) { // 使用圓環、圓柱與方塊建立簡化腳踏車。
    const bike = new THREE.Group(); // 建立腳踏車群組。
    parent.add(bike); // 將腳踏車加入騎士群組。
    const wheelMaterial = material('#26333b'); // 建立深色車輪材質。
    const wheelGeometry = new THREE.TorusGeometry(0.39, 0.055, 6, 10); // 建立低邊數環形車輪。
    [-0.7, 0.7].forEach((wheelX) => { // 在車架前後安裝兩個車輪。
      const wheel = addMesh(bike, wheelGeometry, wheelMaterial, [wheelX, 0.42, 0]); // 建立腳踏車車輪。
      wheel.rotation.y = Math.PI / 2; // 將環形車輪轉到與行進方向垂直的平面。
      addTube(bike, [wheelX, 0.42, -0.025], [wheelX, 0.42, 0.025], 0.025, '#b7c4c9'); // 建立車輪中央輪軸。
    }); // 結束車輪建立程序。
    addTube(bike, [-0.7, 0.42, 0], [-0.18, 0.42, 0], 0.045, '#d94f4a'); // 建立腳踏車下管。
    addTube(bike, [-0.18, 0.42, 0], [-0.38, 0.94, 0], 0.045, '#d94f4a'); // 建立腳踏車座管。
    addTube(bike, [-0.38, 0.94, 0], [-0.7, 0.42, 0], 0.045, '#d94f4a'); // 建立腳踏車後上叉。
    addTube(bike, [-0.18, 0.42, 0], [0.7, 0.42, 0], 0.045, '#d94f4a'); // 建立腳踏車前下管。
    addTube(bike, [-0.18, 0.42, 0], [0.18, 0.94, 0], 0.045, '#d94f4a'); // 建立腳踏車上管。
    addTube(bike, [0.18, 0.94, 0], [0.7, 0.42, 0], 0.045, '#d94f4a'); // 建立腳踏車前叉。
    addTube(bike, [-0.38, 0.94, 0], [-0.67, 1.02, 0], 0.055, '#493b34'); // 建立腳踏車座墊。
    addTube(bike, [0.7, 0.42, 0], [0.78, 0.94, 0], 0.045, '#687a82'); // 建立腳踏車龍頭立管。
    addTube(bike, [0.58, 0.94, 0], [0.94, 0.94, 0], 0.045, '#687a82'); // 建立腳踏車握把。
    addMesh(bike, new THREE.CylinderGeometry(0.11, 0.11, 0.08, 8), material('#687a82'), [-0.18, 0.42, 0]); // 建立腳踏車曲柄。
  } // 結束腳踏車建立函式。

  function addTraveler(platform, start, end, speed, offset, cyclist, appearance) { // 建立沿兩點往返移動的行人或腳踏車騎士。
    const person = makePerson(platform, appearance, cyclist); // 依外觀設定建立指定交通方式的人物。
    const startPoint = new THREE.Vector3(start[0], platformTop, start[1]); // 將起點轉成場景座標。
    const endPoint = new THREE.Vector3(end[0], platformTop, end[1]); // 將終點轉成場景座標。
    people.push({ ...person, startPoint, endPoint, speed, offset, cyclist }); // 保存動畫需要的路線與速度資料。
  } // 結束移動人物建立函式。

  function makeWalker(platform, start, end, speed, offset, appearance = {}) { // 建立沿平台步道往返散步的路人。
    addTraveler(platform, start, end, speed, offset, false, { shirtColor: '#e58a58', hairColor: '#493126', hat: false, backpack: false, pet: false, ...appearance }); // 以可設定外觀建立散步路人。
  } // 結束散步路人建立函式。

  function makeCyclist(platform, start, end, speed, offset, appearance = {}) { // 建立沿平台步道往返騎行的路人。
    addTraveler(platform, start, end, speed, offset, true, { shirtColor: '#4d8db5', hairColor: '#392a22', hat: false, backpack: false, pet: false, ...appearance }); // 以可設定外觀建立腳踏車騎士。
  } // 結束腳踏車騎士建立函式。

  function updateTravelers(time) { // 更新行人位置、面向與走路擺臂動畫。
    people.forEach((person) => { // 逐一更新場景中的移動人物。
      const distance = person.startPoint.distanceTo(person.endPoint); // 計算人物路線的總長度。
      const progress = (time * person.speed + person.offset) % (distance * 2); // 計算往返路線上的循環距離。
      const forward = progress <= distance; // 判斷人物是否正沿起點往終點移動。
      const along = forward ? progress : distance * 2 - progress; // 將循環距離折返成路線上的位置。
      const direction = new THREE.Vector3().subVectors(person.endPoint, person.startPoint).normalize(); // 計算路線前進方向。
      person.group.position.copy(person.startPoint).addScaledVector(direction, along); // 將人物移動到起點與終點之間。
      person.group.rotation.y = Math.atan2(-direction.z, direction.x) + (forward ? 0 : Math.PI); // 讓人物朝向目前的前進方向。
      person.limbs.forEach(({ shoulder, elbow, hip, knee, side }) => { // 逐一更新人物肩、肘、髖與膝關節。
        const phase = time * 7 + (side + 1) * Math.PI / 2; // 計算左右手腳交錯的動畫相位。
        if (person.cyclist) { // 讓騎士雙腿呈現踩踏動作。
          hip.rotation.z = Math.sin(phase) * 0.42; // 以前後擺動髖關節模擬踩踏。
          knee.rotation.z = Math.max(0, Math.cos(phase)) * 0.48; // 配合髖部彎曲膝關節。
          shoulder.rotation.z = 0.8; // 維持騎士手臂向前扶住車把。
          elbow.rotation.z = -0.3; // 保持手肘自然微彎。
        } else { // 讓步行者手腳前後交錯擺動。
          const swing = Math.sin(phase) * 0.34; // 計算手腳前後擺動幅度。
          hip.rotation.z = swing; // 以前後擺動髖關節帶動大腿。
          knee.rotation.z = Math.max(0, -Math.sin(phase)) * 0.42; // 在腿往後時自然彎曲膝關節。
          shoulder.rotation.z = -swing * 0.9; // 以前後擺動肩關節帶動手臂。
          elbow.rotation.z = -0.12; // 讓步行者手肘保持輕微彎曲。
        } // 結束步行與騎乘動畫分流。
      }); // 結束所有人物關節動畫更新。
    }); // 結束所有移動人物更新。
  } // 結束人物動畫更新函式。

  function setPlayerStatus(message) { // 更新玩家設定面板的操作提示。
    const status = document.getElementById('player-status'); // 取得玩家操作狀態文字元素。
    if (status) { status.textContent = message; } // 在面板存在時顯示最新操作狀態。
  } // 結束玩家狀態提示更新函式。

  function movePlayerToIsland(destination, destinationIsland) { // 建立玩家在島內或跨島的行走路線。
    const safeDestination = findSafeDestination(destination, destinationIsland); // 將目的地修正到平台內可安全站立的位置。
    if (!safeDestination) { setPlayerStatus('附近沒有可抵達的位置，請選擇其他步道。'); return; } // 找不到安全目的地時明確提示使用者。
    destination = safeDestination; // 使用修正後的位置建立玩家路線。
    if (player.moving) { // 玩家移動期間將新目的地排入佇列。
      player.queuedDestination = { position: destination.clone(), islandIndex: destinationIsland }; // 保存最新的待前往目的地。
      setPlayerStatus('角色移動中，已記下下一個目的地。'); // 告知玩家目的地將在目前行程後執行。
      return; // 等目前路線完成後再開始新目的地。
    } // 結束移動中目的地排程判斷。
    const route = []; // 建立本次移動所需的中繼路線。
    if (player.islandIndex !== destinationIsland) { // 目的地在不同島時必須經由連接橋梁。
      const connection = bridgeConnections.find((bridge) => (bridge.startIsland === player.islandIndex && bridge.endIsland === destinationIsland) || (bridge.startIsland === destinationIsland && bridge.endIsland === player.islandIndex)); // 找出連接起點島與目的地島的橋。
      if (!connection) { setPlayerStatus('目前沒有通往該處的橋梁。'); return; } // 找不到可通行橋梁時明確提示。
      const direction = new THREE.Vector3().subVectors(connection.endPoint, connection.startPoint).normalize(); // 計算橋梁的前進方向。
      const fromStart = connection.startIsland === player.islandIndex; // 判斷玩家是否從橋梁建立時的起點島出發。
      const islandEntry = (fromStart ? connection.startPoint : connection.endPoint).clone().addScaledVector(direction, fromStart ? -0.22 : 0.22); // 設定玩家由島內走向橋面的入口。
      const islandExit = (fromStart ? connection.endPoint : connection.startPoint).clone().addScaledVector(direction, fromStart ? 0.22 : -0.22); // 設定玩家由橋面走入目的地島的位置。
      route.push(islandEntry, islandExit); // 將橋梁兩側入口加入移動路線。
    } // 結束跨島橋梁路徑建立。
    route.push(destination.clone().setY(platformTop)); // 加入平台上的最終目的地。
    player.waypoints = route; // 保存本次路線上的所有中繼點。
    player.waypointIndex = 0; // 從路線第一個點開始移動。
    player.targetIsland = destinationIsland; // 記錄抵達後所在的島。
    player.moving = true; // 啟動玩家移動動畫。
    player.isWalking = true; // 讓玩家進入行走動作。
    cameraFollowEnabled = true; // 玩家開始前往目的地後啟用平滑攝影機跟隨。
    setPlayerStatus(`前往第 ${destinationIsland + 1} 座島…`); // 顯示玩家目前的移動目的地。
  } // 結束玩家路線建立函式。

  function isWalkablePosition(x, z) { // 限制玩家位置在三座平台或橋面範圍內。
    const platformLimit = platformSize / 2 - playerRadius * 0.35; // 為平台邊緣保留角色碰撞安全距離。
    const onPlatform = platformCenters.some((center) => Math.abs(x - center.x) <= platformLimit && Math.abs(z - center.z) <= platformLimit); // 檢查玩家是否位於任一方形平台。
    if (onPlatform) { return true; } // 平台內的位置可供玩家行走。
    return bridgeConnections.some((bridge) => { // 逐一檢查橋面範圍。
      const relativeX = x - bridge.startPoint.x; // 計算玩家相對於橋梁起點的水平位置。
      const relativeZ = z - bridge.startPoint.z; // 計算玩家相對於橋梁起點的深度位置。
      const along = relativeX * bridge.direction.x + relativeZ * bridge.direction.z; // 計算玩家沿橋梁方向的位置。
      const across = Math.abs(relativeX * bridge.direction.z - relativeZ * bridge.direction.x); // 計算玩家偏離橋梁中心線的距離。
      return along >= -playerRadius && along <= bridge.length + playerRadius && across <= bridge.halfWidth - playerRadius * 0.55; // 只允許玩家在橋面安全範圍內通行。
    }); // 結束橋面範圍檢查。
  } // 結束可行走範圍檢查函式。

  function resolveObstaclePosition(x, z, deltaX, deltaZ) { // 將玩家推離樹幹、長椅與路燈的碰撞圓。
    let resolvedX = x; // 保存碰撞解析後的水平位置。
    let resolvedZ = z; // 保存碰撞解析後的深度位置。
    for (let pass = 0; pass < 3; pass += 1) { // 多次解析以避免同時貼近多個障礙物。
      obstacles.forEach((obstacle) => { // 逐一處理場景中的障礙物。
        let awayX = resolvedX - obstacle.x; // 計算玩家相對障礙物的水平方向。
        let awayZ = resolvedZ - obstacle.z; // 計算玩家相對障礙物的深度方向。
        let distance = Math.hypot(awayX, awayZ); // 計算玩家與障礙物中心的距離。
        const minimumDistance = obstacle.radius + playerRadius; // 計算玩家與障礙物保持接觸所需距離。
        if (distance >= minimumDistance) { return; } // 距離足夠時不需要修正。
        if (distance < 0.0001) { awayX = -deltaX; awayZ = -deltaZ; distance = Math.hypot(awayX, awayZ) || 1; } // 重疊中心時使用移動反方向建立碰撞法線。
        resolvedX = obstacle.x + awayX / distance * minimumDistance; // 將玩家推出障礙物外側。
        resolvedZ = obstacle.z + awayZ / distance * minimumDistance; // 保留沿障礙物邊緣滑動的位置。
      }); // 結束單輪障礙物解析。
    } // 結束重疊障礙物處理。
    return { x: resolvedX, z: resolvedZ }; // 回傳解析後的位置。
  } // 結束障礙物位置解析函式。

  function canStandAt(x, z) { // 確認玩家位置同時符合地面範圍與障礙物碰撞條件。
    if (!isWalkablePosition(x, z)) { return false; } // 水面與平台外區域不允許通行。
    return !obstacles.some((obstacle) => Math.hypot(x - obstacle.x, z - obstacle.z) < obstacle.radius + playerRadius - 0.001); // 障礙物周圍保留角色碰撞半徑。
  } // 結束玩家位置有效性檢查。

  function movePlayerByWorldDelta(deltaX, deltaZ) { // 分段移動並在碰撞時沿障礙物邊緣滑行。
    const distance = Math.hypot(deltaX, deltaZ); // 計算本次要求移動的總距離。
    if (distance < 0.0001) { return false; } // 忽略沒有位移的輸入。
    const steps = Math.max(1, Math.ceil(distance / 0.08)); // 將位移切成短步以避免穿過窄橋或障礙物。
    const stepX = deltaX / steps; // 計算每一小步的水平距離。
    const stepZ = deltaZ / steps; // 計算每一小步的深度距離。
    let moved = false; // 記錄玩家是否有成功移動。
    for (let step = 0; step < steps; step += 1) { // 逐步檢查移動路徑上的碰撞。
      const currentX = player.group.position.x; // 取得玩家目前的水平座標。
      const currentZ = player.group.position.z; // 取得玩家目前的深度座標。
      const candidate = resolveObstaclePosition(currentX + stepX, currentZ + stepZ, stepX, stepZ); // 計算完整移動並推出障礙物的候選位置。
      const progressX = candidate.x - currentX; // 計算碰撞解析後的實際水平位移。
      const progressZ = candidate.z - currentZ; // 計算碰撞解析後的實際深度位移。
      if (canStandAt(candidate.x, candidate.z) && progressX * stepX + progressZ * stepZ > 0.00001) { player.group.position.set(candidate.x, platformTop, candidate.z); moved = true; continue; } // 可前進時採用完整移動並沿圓形障礙邊緣滑行。
      const stepDistance = Math.hypot(stepX, stepZ); // 計算本次短步長度以供碰撞時沿切線繞行。
      const blockingObstacle = obstacles.find((obstacle) => Math.hypot(currentX - obstacle.x, currentZ - obstacle.z) <= obstacle.radius + playerRadius + stepDistance && Math.hypot(currentX + stepX - obstacle.x, currentZ + stepZ - obstacle.z) < obstacle.radius + playerRadius); // 找出阻擋目前前進方向的最近障礙物。
      if (blockingObstacle) { // 正面遇到障礙時嘗試沿其切線繞行。
        let normalX = currentX - blockingObstacle.x; // 計算玩家目前遠離障礙物的水平法線。
        let normalZ = currentZ - blockingObstacle.z; // 計算玩家目前遠離障礙物的深度法線。
        let normalLength = Math.hypot(normalX, normalZ); // 計算目前位置的法線長度。
        if (normalLength < 0.0001) { normalX = -stepX; normalZ = -stepZ; normalLength = stepDistance || 1; } // 玩家重疊障礙中心時以移動反方向建立法線。
        normalX /= normalLength; // 將障礙物法線正規化。
        normalZ /= normalLength; // 將障礙物法線正規化。
        let tangentX = -normalZ; // 取得障礙物邊緣的第一個切線方向。
        let tangentZ = normalX; // 取得障礙物邊緣的第一個切線方向。
        if (tangentX * stepX + tangentZ * stepZ < 0) { tangentX *= -1; tangentZ *= -1; } // 選擇順著玩家原始輸入前進的切線方向。
        const tangent = resolveObstaclePosition(currentX + tangentX * stepDistance, currentZ + tangentZ * stepDistance, tangentX * stepDistance, tangentZ * stepDistance); // 沿障礙物切線計算繞行候選位置。
        if (canStandAt(tangent.x, tangent.z) && Math.hypot(tangent.x - currentX, tangent.z - currentZ) > 0.001) { player.group.position.set(tangent.x, platformTop, tangent.z); moved = true; continue; } // 切線位置有效時沿障礙邊緣繼續移動。
      } // 結束障礙物切線繞行。
      const slideX = resolveObstaclePosition(currentX + stepX, currentZ, stepX, 0); // 嘗試只沿水平軸滑動。
      if (canStandAt(slideX.x, slideX.z) && Math.abs(slideX.x - currentX) + Math.abs(slideX.z - currentZ) > 0.001) { player.group.position.set(slideX.x, platformTop, slideX.z); moved = true; continue; } // 水平軸可行時沿邊滑過障礙。
      const slideZ = resolveObstaclePosition(currentX, currentZ + stepZ, 0, stepZ); // 嘗試只沿深度軸滑動。
      if (canStandAt(slideZ.x, slideZ.z) && Math.abs(slideZ.x - currentX) + Math.abs(slideZ.z - currentZ) > 0.001) { player.group.position.set(slideZ.x, platformTop, slideZ.z); moved = true; } // 深度軸可行時沿邊滑過障礙。
    } // 結束分段移動與碰撞檢查。
    return moved; // 回傳本次移動是否成功。
  } // 結束碰撞滑動移動函式。

  function findSafeDestination(destination, islandIndex) { // 將點擊位置修正為平台內且不在障礙物中的安全目的地。
    const center = platformCenters[islandIndex]; // 取得目的地所在的平台中心。
    const limit = platformSize / 2 - playerRadius * 0.35; // 設定目的地距平台邊緣的安全範圍。
    const safe = destination.clone(); // 複製目的地以避免修改原始集章座標。
    safe.x = THREE.MathUtils.clamp(safe.x, center.x - limit, center.x + limit); // 將目的地水平位置限制在平台內。
    safe.z = THREE.MathUtils.clamp(safe.z, center.z - limit, center.z + limit); // 將目的地深度限制在平台內。
    safe.y = platformTop; // 將目的地高度固定在平台表面。
    if (canStandAt(safe.x, safe.z)) { return safe; } // 原始位置可行時直接使用。
    for (let radius = 0.25; radius <= 2.5; radius += 0.25) { // 由近至遠搜尋周圍可行走的位置。
      for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 8) { // 以十六個方向掃描安全位置。
        const x = THREE.MathUtils.clamp(safe.x + Math.cos(angle) * radius, center.x - limit, center.x + limit); // 計算候選水平位置。
        const z = THREE.MathUtils.clamp(safe.z + Math.sin(angle) * radius, center.z - limit, center.z + limit); // 計算候選深度位置。
        if (canStandAt(x, z)) { return new THREE.Vector3(x, platformTop, z); } // 回傳第一個可安全抵達的位置。
      } // 結束目前半徑的方向搜尋。
    } // 結束周圍安全位置搜尋。
    return null; // 附近沒有可走位置時回傳明確的無效目的地。
  } // 結束安全目的地搜尋函式。

  function findIslandAt(x, z) { // 判斷玩家目前是否站在某一座平台上。
    const limit = platformSize / 2 - playerRadius * 0.35; // 使用與行走邊界一致的平台內縮範圍。
    return platformCenters.findIndex((center) => Math.abs(x - center.x) <= limit && Math.abs(z - center.z) <= limit); // 回傳玩家所在的平台編號，橋上則回傳負數。
  } // 結束目前島嶼查詢函式。

  function setPlayerInput(horizontal, forward) { // 接收 p5.js 方向鍵換算後的水平與前進輸入。
    if (!player) { return; } // 玩家尚未初始化時忽略方向鍵輸入。
    player.input.horizontal = THREE.MathUtils.clamp(horizontal, -1, 1); // 保存左右方向鍵輸入。
    player.input.forward = THREE.MathUtils.clamp(forward, -1, 1); // 保存前後方向鍵輸入。
  } // 結束方向鍵輸入設定函式。

  function movePlayerToPointer(event) { // 將畫布點擊位置轉換成平台上的玩家目的地。
    const bounds = renderer.domElement.getBoundingClientRect(); // 取得 Three.js 畫布在瀏覽器中的尺寸與位置。
    const localX = event.clientX - bounds.left; // 計算點擊位置相對於畫布左側的距離。
    const localY = event.clientY - bounds.top; // 計算點擊位置相對於畫布頂端的距離。
    if (localX < 305 && localY < 145) { return; } // 忽略左上角的操作提示與集章進度區域。
    const pointer = new THREE.Vector2((localX / bounds.width) * 2 - 1, -(localY / bounds.height) * 2 + 1); // 將畫布座標換算成攝影機射線座標。
    scene.updateMatrixWorld(true); // 更新場景矩陣以取得正確的射線相交位置。
    camera.updateMatrixWorld(true); // 更新攝影機世界矩陣以使用最新的俯視與旋轉角度。
    raycaster.setFromCamera(pointer, camera); // 從攝影機穿過點擊位置建立射線。
    const hits = raycaster.intersectObjects(walkableSurfaces.map((surface) => surface.mesh), false); // 僅偵測三座島的平台步道面。
    const hit = hits.find((intersection) => intersection.face && intersection.face.normal.y > 0.9); // 只接受平台朝上的步道表面。
    if (!hit) { setPlayerStatus('請點擊任一座島上的步道來移動角色。'); return; } // 點擊水面或畫面空處時提示可用位置。
    const surface = walkableSurfaces.find((item) => item.mesh === hit.object); // 找出點擊位置所屬的平台。
    if (!surface) { setPlayerStatus('無法辨識目的地平台，請再點一次。'); return; } // 找不到平台資料時明確提示。
    const destination = hit.point.clone().setY(platformTop); // 將點擊位置固定在平台步道高度。
    movePlayerToIsland(destination, surface.islandIndex); // 讓玩家沿島內步道或連接橋前往目的地。
  } // 結束滑鼠點擊目的地轉換函式。

  function updatePlayer(delta, time) { // 逐影格更新玩家位置、朝向與行走關節。
    if (!player) { return; } // 玩家尚未建立時不更新。
    const horizontalInput = player.input.horizontal; // 讀取方向鍵換算後的畫面左右輸入。
    const forwardInput = player.input.forward; // 讀取方向鍵換算後的畫面前後輸入。
    if (Math.abs(horizontalInput) + Math.abs(forwardInput) > 0.001) { // 有方向鍵輸入時改由玩家直接控制。
      if (player.moving) { // 手動操作時停止自動尋路並清除其待辦目的地。
        player.moving = false; // 結束目前的自動移動狀態。
        player.waypoints = []; // 清除尚未完成的中繼路線。
        player.waypointIndex = 0; // 重設路線索引。
        player.queuedDestination = null; // 清除自動移動期間排隊的目的地。
      } // 結束自動尋路取消判斷。
      const inputLength = Math.hypot(horizontalInput, forwardInput) || 1; // 正規化斜向輸入以保持一致移動速度。
      const horizontal = horizontalInput / inputLength; // 取得正規化左右輸入。
      const forward = forwardInput / inputLength; // 取得正規化前後輸入。
      const rightX = Math.cos(orbitYaw); // 取得相機畫面右方對應的世界水平方向。
      const rightZ = -Math.sin(orbitYaw); // 取得相機畫面右方對應的世界深度方向。
      const forwardX = -Math.sin(orbitYaw); // 取得相機畫面上方對應的世界水平方向。
      const forwardZ = -Math.cos(orbitYaw); // 取得相機畫面上方對應的世界深度方向。
      const deltaX = (rightX * horizontal + forwardX * forward) * 3.2 * Math.min(delta, 0.06); // 依相機方位計算玩家水平移動量。
      const deltaZ = (rightZ * horizontal + forwardZ * forward) * 3.2 * Math.min(delta, 0.06); // 依相機方位計算玩家深度移動量。
      const previousX = player.group.position.x; // 保存移動前的水平座標以計算實際行進方向。
      const previousZ = player.group.position.z; // 保存移動前的深度座標以計算實際行進方向。
      player.isWalking = movePlayerByWorldDelta(deltaX, deltaZ); // 僅在可行走區移動並沿碰撞障礙滑行。
      if (player.isWalking) { // 玩家實際移動時更新角色朝向與攝影機跟隨狀態。
        player.group.rotation.y = Math.atan2(-(player.group.position.z - previousZ), player.group.position.x - previousX); // 讓角色朝向碰撞解析後的實際移動方向。
        cameraFollowEnabled = true; // 玩家開始手動移動後啟用平滑攝影機跟隨。
        const island = findIslandAt(player.group.position.x, player.group.position.z); // 判斷玩家是否已從橋面走上另一座島。
        if (island >= 0) { player.islandIndex = island; } // 更新玩家所在島嶼供後續點擊尋路使用。
      } // 結束玩家實際移動後的狀態更新。
    } else if (player.moving) { // 玩家正在前往指定目的地時逐段走過路線。
      let stepRemaining = 3.2 * Math.min(delta, 0.06); // 依每秒移動速度計算本影格可走距離並限制長時間停頓跳躍。
      while (stepRemaining > 0 && player.waypointIndex < player.waypoints.length) { // 允許一個影格走完多個相鄰的短路徑點。
        const waypoint = player.waypoints[player.waypointIndex]; // 取得目前正在前往的中繼點。
        const dx = waypoint.x - player.group.position.x; // 計算到中繼點的水平差距。
        const dz = waypoint.z - player.group.position.z; // 計算到中繼點的深度差距。
        const distance = Math.hypot(dx, dz); // 計算玩家到中繼點的平面距離。
        if (distance < 0.035) { // 玩家已抵達中繼點時繼續處理下一個位置。
          stepRemaining -= Math.min(distance, stepRemaining); // 扣除已消耗的路徑距離。
          player.waypointIndex += 1; // 轉向下一個中繼點。
        } else { // 尚未抵達時沿目前方向持續步行。
          const travel = Math.min(distance, stepRemaining); // 計算本次可沿路線移動的距離。
          const previousX = player.group.position.x; // 保存移動前的水平座標。
          const previousZ = player.group.position.z; // 保存移動前的深度座標。
          const moved = movePlayerByWorldDelta(dx / distance * travel, dz / distance * travel); // 使用碰撞與平台範圍判定移動到路徑上的下一位置。
          if (!moved) { stepRemaining = 0; break; } // 路線受到阻擋時停止本影格移動，避免穿越障礙。
          player.group.rotation.y = Math.atan2(-(player.group.position.z - previousZ), player.group.position.x - previousX); // 讓角色面向碰撞解析後的實際移動方向。
          stepRemaining -= travel; // 扣除本次已使用的步距。
          player.isWalking = true; // 保持自動行走動畫啟用。
          if (Math.hypot(waypoint.x - player.group.position.x, waypoint.z - player.group.position.z) < 0.035) { player.waypointIndex += 1; } // 僅在實際抵達中繼點後才前往下一段路線。
        } // 結束中繼點距離判斷。
      } // 結束本影格路徑移動。
      if (player.waypointIndex >= player.waypoints.length) { // 所有中繼點走完後完成本次移動。
        player.moving = false; // 停止玩家移動動畫。
        player.isWalking = false; // 停止玩家行走動作。
        player.group.position.copy(player.waypoints[player.waypoints.length - 1]); // 將玩家對齊到已驗證可站立的最終目的地。
        player.islandIndex = player.targetIsland; // 更新玩家目前所在島嶼。
        player.waypoints = []; // 清除已完成的路線。
        const queued = player.queuedDestination; // 取得玩家移動期間記錄的下一個目的地。
        player.queuedDestination = null; // 清除已取出的待辦目的地。
        if (queued) { movePlayerToIsland(queued.position, queued.islandIndex); } // 若有待辦目的地便立即接續移動。
        else { setPlayerStatus(`已抵達第 ${player.islandIndex + 1} 座島。`); } // 顯示玩家已抵達目的地。
      } // 結束玩家抵達判斷。
    } else { player.isWalking = false; } // 沒有方向鍵或自動路徑時讓角色回到站立姿勢。
    if (player.moving && !player.isWalking) { player.isWalking = true; } // 自動路線等待短暫碰撞解析時維持行走動畫。
    player.limbs.forEach(({ shoulder, elbow, hip, knee, side }) => { // 逐一更新玩家肩、肘、髖與膝關節。
      const swing = player.isWalking ? Math.sin(time * 8 + (side + 1) * Math.PI / 2) * 0.34 : 0; // 移動時交錯擺動手腳，停下時自然歸位。
      hip.rotation.z = swing; // 以前後擺動髖關節帶動大腿。
      knee.rotation.z = player.isWalking ? Math.max(0, -Math.sin(time * 8 + (side + 1) * Math.PI / 2)) * 0.4 : 0; // 行走時彎曲膝關節。
      shoulder.rotation.z = -swing * 0.9; // 以前後擺動肩關節帶動手臂。
      elbow.rotation.z = player.isWalking ? -0.12 : 0; // 行走時微彎手肘，站立時放鬆。
    }); // 結束玩家全身關節動畫。
    updateStampCollection(); // 檢查玩家是否走入任一個地面集章圓圈。
  } // 結束玩家逐影格更新函式。

  function setStampFeedback(title, description) { // 更新答題結果與遊戲完成提示。
    const titleElement = document.getElementById('stamp-info-title'); // 取得答題回饋標題元素。
    const descriptionElement = document.getElementById('stamp-description'); // 取得答題回饋說明元素。
    if (titleElement) { titleElement.textContent = title; } // 顯示最新答題結果標題。
    if (descriptionElement) { descriptionElement.textContent = description; } // 顯示下一步操作或完成說明。
  } // 結束答題回饋更新函式。

  function hideQuizPanel() { // 收起數學考題面板。
    const panel = document.getElementById('quiz-panel'); // 取得數學考題面板。
    if (panel) { panel.hidden = true; } // 存在時隱藏目前考題。
    activeQuestionStampId = null; // 清除目前顯示考題的地點紀錄。
  } // 結束考題面板隱藏函式。

  function showStampQuestion(stamp) { // 顯示玩家剛走進的數學選擇題。
    const panel = document.getElementById('quiz-panel'); // 取得數學考題面板。
    const title = document.getElementById('quiz-title'); // 取得考題地點標題。
    const prompt = document.getElementById('quiz-prompt'); // 取得數學題目文字。
    const options = document.getElementById('quiz-options'); // 取得四個答案選項容器。
    if (!panel || !title || !prompt || !options) { throw new Error('找不到數學考題介面所需的 HTML 元素。'); } // 必要題目介面缺少時明確回報錯誤。
    if (activeQuestionStampId !== null) { hideQuizPanel(); } // 顯示新題目之前先收起其他地點的考題。
    const question = stamp.questions[stamp.questionIndex % stamp.questions.length]; // 依該地點答錯次數取出下一道題目。
    const answers = question.options.map((label, index) => ({ label, correct: index === question.answer })); // 將答案文字與正確性配對以便打亂選項順序。
    for (let index = answers.length - 1; index > 0; index -= 1) { const swapIndex = Math.floor(Math.random() * (index + 1)); [answers[index], answers[swapIndex]] = [answers[swapIndex], answers[index]]; } // 隨機排列四個選項避免正確答案固定在同一位置。
    stamp.displayAnswer = answers.findIndex((answer) => answer.correct); // 記錄目前題目打亂後的正確答案位置。
    title.textContent = `第 ${stamp.id} 站・${stamp.name}`; // 顯示題目所屬地點。
    prompt.textContent = question.prompt; // 顯示數學題目。
    options.replaceChildren(); // 清除上一道題目的答案按鈕。
    answers.forEach((answer, index) => { // 建立四個可操作的選項按鈕。
      const button = document.createElement('button'); // 建立答案按鈕。
      button.type = 'button'; // 避免按鈕意外送出其他表單。
      button.className = 'quiz-option'; // 套用考題選項樣式。
      button.textContent = `${String.fromCharCode(65 + index)}. ${answer.label}`; // 顯示選項英文字母與答案。
      button.addEventListener('click', () => answerStampQuestion(stamp.id, index)); // 點擊選項時檢查答案。
      options.appendChild(button); // 將答案選項加入考題面板。
    }); // 結束四個答案選項建立。
    stamp.questionVisible = true; // 記錄此地點的題目正在顯示。
    activeQuestionStampId = stamp.id; // 記錄目前題目所屬的地點。
    panel.hidden = false; // 顯示考題面板。
    setStampFeedback('請選擇答案', '答錯時題目會收起，離開後再回到此點即可挑戰下一題。'); // 提示答題與重試方式。
  } // 結束數學考題顯示函式。

  function answerStampQuestion(stampId, optionIndex) { // 檢查玩家提交的數學選項並更新地點進度。
    const stamp = stamps.find((item) => item.id === stampId); // 找出目前作答的考題地點。
    if (!stamp || stamp.stamped || !stamp.questionVisible) { return; } // 忽略無效、已答對或不再顯示的題目。
    const question = stamp.questions[stamp.questionIndex % stamp.questions.length]; // 取得目前顯示的正確答案資料。
    stamp.questionVisible = false; // 記錄目前題目已完成作答。
    hideQuizPanel(); // 作答後立即收起題目。
    if (optionIndex === stamp.displayAnswer) { // 選項正確時完成此地點的考題。
      stamp.stamped = true; // 將此地點標記為已答對。
      stamp.firstTryCorrect = stamp.questionIndex === 0; // 記錄玩家是否第一次進入該地點就答對。
      stamp.incorrect = false; // 清除該地點先前的答錯標記。
      stamp.diskMaterial.opacity = 0.96; // 顯示實心橘色圓圈代表答對。
      stamp.ringMaterial.color.set('#f28c28'); // 保持答對地點的圓圈為橘色。
      const progress = getStampStatus(); // 計算目前已答對與首次答對的地點數量。
      if (window.MP) { window.MP.progress(progress.collected, progress.firstCorrect); window.MP.send('stamp-correct', { name: stamp.name }); } // 透過官方 MP API 同步答題進度並通知其他玩家。
      const completed = stamps.every((item) => item.stamped); // 判斷五個數學考題是否全部答對。
      if (completed) { setStampFeedback('🎉 全部答對！', '五個地點的數學考題都完成了，恭喜集滿所有印章！'); setPlayerStatus('🎉 全部答對！數學集章任務完成！'); } // 全部答對時顯示完成訊息。
      else { setStampFeedback('✓ 答對了！', `「${stamp.name}」已完成，繼續前往其他地點挑戰。`); } // 單題答對時顯示成功回饋。
      return; // 答對後結束作答處理。
    } // 結束正確答案處理。
    stamp.incorrect = true; // 記錄此地點曾答錯以便進度顯示叉號。
    stamp.questionIndex = (stamp.questionIndex + 1) % stamp.questions.length; // 將下一次挑戰切換到另一道數學題。
    setStampFeedback('✗ 答錯了', '題目已收起；離開這個圓圈，再次移到此地點就會出現下一題。'); // 顯示答錯符號與重新挑戰方式。
  } // 結束考題答案檢查函式。

  function updateStampCollection() { // 玩家進入未完成地點時顯示考題，離開時收起題目。
    stamps.forEach((stamp) => { // 逐一檢查五個數學考題地點。
      const inside = Math.hypot(player.group.position.x - stamp.position.x, player.group.position.z - stamp.position.z) <= stampRadius; // 判斷玩家是否進入地面橘色圓圈。
      if (!inside) { // 玩家離開地點時重設進入狀態。
        if (stamp.inside && stamp.questionVisible && activeQuestionStampId === stamp.id) { stamp.questionVisible = false; hideQuizPanel(); } // 玩家離開時收起未作答的題目。
        stamp.inside = false; // 記錄玩家目前已離開此地點。
        return; // 繼續檢查其他地點。
      } // 結束離開地點處理。
      if (stamp.inside) { return; } // 只有新進入圓圈時才顯示題目。
      stamp.inside = true; // 記錄玩家已進入此地點。
      if (!stamp.stamped) { showStampQuestion(stamp); } // 尚未答對時顯示目前應挑戰的題目。
    }); // 結束所有考題地點檢查。
  } // 結束進入地點顯示考題函式。

  function getStampLabels() { // 將五個集章點換算成 p5.js 畫布上的標籤座標。
    if (!renderer || !camera) { return []; } // 尚未初始化場景時回傳空標籤列表。
    const width = renderer.domElement.clientWidth; // 取得畫布的 CSS 寬度。
    const height = renderer.domElement.clientHeight; // 取得畫布的 CSS 高度。
    const canvasBounds = renderer.domElement.getBoundingClientRect(); // 取得畫布相對於網頁視窗的位置。
    camera.updateMatrixWorld(true); // 使用當前攝影機姿態計算標籤投影。
    const placed = []; // 保存已排列的標籤以避免彼此遮住。
    const obstacles = [{ left: 0, top: 0, right: 305, bottom: 185 }]; // 將左上角操作與答題進度面板列為標籤避讓區。
    ['player-panel', 'stamp-info', 'quiz-panel'].forEach((id) => { // 取得覆蓋在場景上的 HTML 資訊與考題面板。
      const element = document.getElementById(id); // 依識別碼取得資訊面板元素。
      if (element) { // 只為實際存在的面板加入避讓區。
        const bounds = element.getBoundingClientRect(); // 取得資訊面板在視窗中的位置。
        obstacles.push({ left: bounds.left - canvasBounds.left, top: bounds.top - canvasBounds.top, right: bounds.right - canvasBounds.left, bottom: bounds.bottom - canvasBounds.top }); // 將資訊面板範圍換算成畫布座標。
      } // 結束單一面板範圍處理。
    }); // 結束資訊面板範圍收集。
    stamps.forEach((stamp) => { // 逐一計算每個集章標籤的位置。
      const anchor = stamp.position.clone().add(new THREE.Vector3(0, 2.35, 0)).project(camera); // 將空中標籤錨點投影到畫面座標。
      if (anchor.z < -1 || anchor.z > 1) { return; } // 忽略攝影機視錐外的集章點。
      const label = `${stamp.id}．${stamp.name}`; // 組合標籤上的編號與地點名稱。
      const labelWidth = Math.max(82, label.length * 12 + 22); // 依標籤字數估算白色膠囊標籤寬度。
      const labelHeight = 28; // 設定標籤高度。
      const anchorX = (anchor.x + 1) * width / 2; // 換算標籤錨點的畫面水平位置。
      const anchorY = (1 - anchor.y) * height / 2; // 換算標籤錨點的畫面垂直位置。
      const offsets = [[0, 0], [0, 36], [0, -36], [0, 72], [0, -72], [-58, 0], [58, 0], [-58, 36], [58, 36], [-58, -36], [58, -36], [0, 108], [0, -108], [-100, 72], [100, 72], [-100, -72], [100, -72]]; // 依序嘗試原位、上下與左右標籤位置。
      let chosen = null; // 保存不會遮住介面或其他標籤的位置。
      offsets.some(([offsetX, offsetY]) => { // 依候選位置尋找第一個可用標籤位置。
        const candidateX = THREE.MathUtils.clamp(anchorX + offsetX, labelWidth / 2 + 4, width - labelWidth / 2 - 4); // 將候選水平位置限制在畫布範圍內。
        const candidateY = THREE.MathUtils.clamp(anchorY + offsetY, labelHeight / 2 + 4, height - labelHeight / 2 - 4); // 將候選垂直位置限制在畫布範圍內。
        const overlapsLabel = placed.some((item) => Math.abs(item.x - candidateX) < (item.width + labelWidth) / 2 + 4 && Math.abs(item.y - candidateY) < labelHeight + 3); // 檢查候選位置是否遮住其他標籤。
        const overlapsPanel = obstacles.some((item) => candidateX + labelWidth / 2 > item.left && candidateX - labelWidth / 2 < item.right && candidateY + labelHeight / 2 > item.top && candidateY - labelHeight / 2 < item.bottom); // 檢查候選位置是否被操作介面遮住。
        if (!overlapsLabel && !overlapsPanel) { chosen = { x: candidateX, y: candidateY }; return true; } // 選用第一個不重疊的位置。
        return false; // 繼續嘗試下一個候選位置。
      }); // 結束候選標籤位置搜尋。
      const x = chosen ? chosen.x : THREE.MathUtils.clamp(anchorX, labelWidth / 2 + 4, width - labelWidth / 2 - 4); // 採用可用水平位置或回退至錨點。
      const y = chosen ? chosen.y : THREE.MathUtils.clamp(anchorY, labelHeight / 2 + 4, height - labelHeight / 2 - 4); // 採用可用垂直位置或回退至錨點。
      placed.push({ id: stamp.id, x, y, anchorX, anchorY, width: labelWidth, height: labelHeight, label, stamped: stamp.stamped }); // 保存標籤位置、文字與蓋章狀態。
    }); // 結束所有集章標籤投影。
    return placed; // 回傳供 p5.js 繪製與點擊判定使用的標籤。
  } // 結束集章標籤投影函式。

  function activateStampLabelAt(x, y) { // 玩家點擊 p5 集章標籤時開始前往對應地點。
    const label = getStampLabels().find((item) => x >= item.x - item.width / 2 && x <= item.x + item.width / 2 && y >= item.y - item.height / 2 && y <= item.y + item.height / 2); // 找出滑鼠點到的集章標籤。
    if (!label) { return false; } // 沒有點到標籤時交由一般平台點擊處理。
    const stamp = stamps.find((item) => item.id === label.id); // 取得標籤對應的集章點資料。
    movePlayerToIsland(stamp.position, stamp.islandIndex); // 讓玩家走到標籤所代表的集章圓圈。
    return true; // 告知滑鼠事件已由集章標籤處理。
  } // 結束集章標籤點擊處理。

  function getStampStatus() { // 提供 p5.js 顯示目前集章進度。
    const collected = stamps.filter((stamp) => stamp.stamped).length; // 計算已蓋章的地點數量。
    const marks = stamps.map((stamp) => stamp.stamped ? '✓' : stamp.incorrect ? '✗' : '○'); // 依答題狀態產生勾號、叉號或未作答圓圈。
    const firstCorrect = stamps.filter((stamp) => stamp.stamped && stamp.firstTryCorrect).length; // 計算第一次作答就答對的地點數量。
    return { collected, total: stamps.length, firstCorrect, completed: stamps.length > 0 && collected === stamps.length, marks }; // 回傳答對數量、首次答對數、完成狀態與圖示。
  } // 結束集章進度查詢函式。

  function resetRound() { // 教師重置新一局時清空本機所有答題地點狀態。
    hideQuizPanel(); // 收起目前顯示的數學題目。
    stamps.forEach((stamp) => { stamp.stamped = false; stamp.incorrect = false; stamp.firstTryCorrect = false; stamp.questionIndex = 0; stamp.inside = false; stamp.questionVisible = false; stamp.diskMaterial.opacity = 0; stamp.ringMaterial.color.set('#ef861f'); }); // 將每個地點恢復成未作答的空心橘圈。
    setStampFeedback('數學集章任務', '新的一局開始了，走進空心橘圈回答數學選擇題。'); // 更新新一局的操作提示。
  } // 結束本機新一局重置函式。

  function buildScene() { // 建立水面、光源、平台、橋梁與所有場景物件。
    scene = new THREE.Scene(); // 建立 Three.js 場景。
    scene.background = new THREE.Color('#bfeaf4'); // 設定天空與遠景為淡藍色。
    scene.fog = new THREE.Fog('#bfeaf4', 180, 360); // 以淡藍薄霧柔化場景遠景。
    const water = addMesh(scene, new THREE.PlaneGeometry(1000, 1000), material('#8fd5e5', 0.32), [0, -0.68, 0], false); // 建立延伸至遠方的淡藍色水面。
    water.rotation.x = -Math.PI / 2; // 將水面旋轉成水平平面。
    const hemisphere = new THREE.HemisphereLight('#f5fbff', '#7b9aa0', 2.05); // 建立柔和的天空與地面環境光。
    scene.add(hemisphere); // 將環境光加入場景。
    const sunlight = new THREE.DirectionalLight('#fff1d2', 3.2); // 建立溫暖的方向光以產生柔和陰影。
    sunlight.position.set(-15, 27, 18); // 設定由左上方照向場景的光線方向。
    sunlight.castShadow = true; // 啟用方向光的陰影投射。
    sunlight.shadow.mapSize.set(2048, 2048); // 提升陰影貼圖解析度。
    sunlight.shadow.camera.left = -34; // 設定陰影攝影機左界。
    sunlight.shadow.camera.right = 34; // 設定陰影攝影機右界。
    sunlight.shadow.camera.top = 28; // 設定陰影攝影機上界。
    sunlight.shadow.camera.bottom = -28; // 設定陰影攝影機下界。
    sunlight.shadow.bias = -0.00025; // 降低陰影表面產生的條紋瑕疵。
    sunlight.shadow.radius = 5; // 柔化方向光投射的陰影邊緣。
    scene.add(sunlight); // 將方向光加入場景。
    platformCenters.forEach((center, index) => makePlatform(center, index)); // 建立三座各具造景的方形平台。
    makeBridge(platformCenters[0], platformCenters[1], 0, 1); // 連接三角形底邊的第一與第二座平台。
    makeBridge(platformCenters[1], platformCenters[2], 1, 2); // 連接三角形右側的第二與第三座平台。
    makeBridge(platformCenters[2], platformCenters[0], 2, 0); // 連接三角形左側的第三與第一座平台。
    createStamps(); // 在三座島上建立五個集章圓圈。
    createPlayer(); // 建立初始位於第一座島上的玩家角色。
  } // 結束場景建構函式。

  function init(container, initialViewSize) { // 初始化 Three.js 渲染器、攝影機與場景。
    viewSize = initialViewSize; // 記錄 p5 傳入的攝影機視野角度。
    scene = new THREE.Scene(); // 先建立場景以供物件建構函式使用。
    camera = new THREE.PerspectiveCamera(viewSize, window.innerWidth / window.innerHeight, 0.1, 500); // 建立透視攝影機。
    updateCameraFraming(window.innerWidth, window.innerHeight); // 依螢幕比例調整右上方斜俯視攝影機距離。
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false }); // 建立啟用抗鋸齒的 WebGL 渲染器。
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75)); // 限制像素比以兼顧畫面品質與效能。
    renderer.setSize(window.innerWidth, window.innerHeight); // 將 Three.js 畫布填滿瀏覽器視窗。
    renderer.shadowMap.enabled = true; // 啟用陰影貼圖。
    renderer.shadowMap.type = THREE.PCFSoftShadowMap; // 使用柔和陰影演算法。
    renderer.outputColorSpace = THREE.SRGBColorSpace; // 使用 sRGB 色彩空間呈現自然色彩。
    renderer.toneMapping = THREE.ACESFilmicToneMapping; // 使用柔和電影色調映射。
    renderer.toneMappingExposure = 1.08; // 微調場景曝光亮度。
    renderer.domElement.className = 'three-scene'; // 加上專用類別以便由 CSS 控制圖層。
    container.appendChild(renderer.domElement); // 將 Three.js 畫布加入網頁。
    inputCanvas = container.querySelector('canvas.p5Canvas'); // 取得上層 p5 畫布以保留原本的滾輪事件處理。
    if (!inputCanvas) { throw new Error('找不到 p5 互動畫布，無法啟用攝影機操作。'); } // 畫布缺失時明確回報初始化錯誤。
    inputCanvas.addEventListener('pointerdown', handlePointerDown); // 在畫布上按下左鍵時開始攝影機拖曳。
    inputCanvas.addEventListener('pointermove', handlePointerMove); // 隨滑鼠移動更新攝影機旋轉角度。
    inputCanvas.addEventListener('pointerup', handlePointerUp); // 放開滑鼠時結束攝影機拖曳。
    inputCanvas.addEventListener('pointercancel', handlePointerCancel); // 指標操作取消時安全結束拖曳而不發出移動指令。
    clock = new THREE.Clock(); // 建立場景動畫計時器。
    buildScene(); // 建立水面、平台、橋梁、植栽、照明與路人。
    setViewSize(viewSize); // 套用初始攝影機視野角度。
    bindPlayerControls(); // 連結角色設定面板並即時更新玩家外觀。
  } // 結束 Three.js 初始化函式。

  function render() { // 更新場景動畫並繪製目前影格。
    if (!renderer || !scene || !camera) { return; } // 尚未初始化時不執行渲染。
    const delta = clock.getDelta(); // 取得本影格經過的秒數以計算玩家移動距離。
    updateTravelers(clock.elapsedTime); // 依經過時間更新步行者與騎士的位置。
    updatePlayer(delta, clock.elapsedTime); // 更新玩家的移動路徑與關節動畫。
    remotePlayers.forEach((remote) => remote.group.position.lerp(remote.target, 1 - Math.exp(-12 * Math.min(delta, 0.1)))); // 平滑插值其他玩家的位置以減少網路同步跳動。
    if (cameraFollowEnabled && player) { // 玩家開始移動後以平滑方式跟隨角色。
      const target = new THREE.Vector3(player.group.position.x, 0.55, player.group.position.z); // 將攝影機注視點移到玩家所在位置。
      cameraTarget.lerp(target, 1 - Math.exp(-4.5 * Math.min(delta, 0.1))); // 以與影格率無關的緩動平滑追蹤玩家。
      updateCameraOrbit(); // 保留目前的縮放、方位與俯仰並更新攝影機位置。
    } // 結束攝影機平滑跟隨。
    renderer.render(scene, camera); // 使用透視攝影機繪製整個 3D 場景。
  } // 結束場景繪製函式。

  function setViewSize(nextSize) { // 更新透視攝影機視野角度以縮放場景。
    viewSize = nextSize; // 保存新視野角度。
    if (camera) { camera.fov = viewSize; camera.updateProjectionMatrix(); } // 更新攝影機投影矩陣以套用縮放。
  } // 結束攝影機縮放函式。

  function updateCameraFraming(width, height) { // 在窄螢幕上拉遠攝影機以顯示完整的三座平台。
    const aspect = width / Math.max(height, 1); // 計算視窗長寬比並避免除以零。
    const distanceScale = Math.max(1, 1.15 / aspect); // 只在直向或窄畫面時增加攝影機距離。
    orbitRadius = Math.hypot(25, 25, 32) * distanceScale; // 根據畫面比例更新攝影機環繞半徑。
    updateCameraOrbit(); // 使用目前的旋轉與俯仰角重新放置攝影機。
  } // 結束自動取景函式。

  function updateCameraOrbit() { // 依水平方位角、俯仰角與距離更新攝影機位置。
    const elevation = THREE.MathUtils.degToRad(orbitElevation); // 將俯仰角由度數轉換成弧度。
    const horizontalRadius = orbitRadius * Math.cos(elevation); // 計算攝影機在水平面的投影距離。
    camera.position.set(cameraTarget.x + Math.sin(orbitYaw) * horizontalRadius, cameraTarget.y + Math.sin(elevation) * orbitRadius, cameraTarget.z + Math.cos(orbitYaw) * horizontalRadius); // 將攝影機放置在環繞注視點的位置。
    camera.lookAt(cameraTarget); // 讓攝影機持續注視場景中心。
  } // 結束攝影機軌道位置更新。

  function handlePointerDown(event) { // 左鍵按下時開始拖曳控制攝影機。
    if (event.button !== 0) { return; } // 忽略右鍵與中鍵。
    isPointerDown = true; // 記錄左鍵按住以待分辨點擊或拖曳。
    isDragging = false; // 尚未超過移動門檻前將操作視為單純點擊。
    pointerStart = { x: event.clientX, y: event.clientY }; // 記錄左鍵按下時的位置。
    previousPointer = { x: event.clientX, y: event.clientY }; // 記錄拖曳起始滑鼠位置。
    inputCanvas.setPointerCapture(event.pointerId); // 即使滑鼠移出畫布也持續接收拖曳事件。
    event.preventDefault(); // 避免拖曳時選取頁面文字。
  } // 結束左鍵按下事件處理。

  function handlePointerMove(event) { // 拖曳時以左右與上下移動控制攝影機旋轉。
    if (!isPointerDown) { return; } // 未按住左鍵時不改變攝影機角度。
    if (!isDragging && Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) > 5) { isDragging = true; } // 滑鼠移動超過門檻後才進入攝影機拖曳模式。
    if (!isDragging) { return; } // 小幅游標抖動仍視為點擊，不旋轉攝影機。
    const deltaX = event.clientX - previousPointer.x; // 計算滑鼠水平移動距離。
    const deltaY = event.clientY - previousPointer.y; // 計算滑鼠垂直移動距離。
    orbitYaw -= deltaX * 0.006; // 左右拖曳旋轉攝影機水平方位。
    orbitElevation = THREE.MathUtils.clamp(orbitElevation + deltaY * 0.22, 15, 50); // 上下拖曳調整俯仰並限制在15至50度。
    previousPointer = { x: event.clientX, y: event.clientY }; // 更新滑鼠位置供下一次拖曳計算。
    updateCameraOrbit(); // 立即套用新的攝影機角度。
  } // 結束滑鼠移動事件處理。

  function handlePointerUp(event) { // 左鍵放開或拖曳取消時結束攝影機控制。
    if (!isPointerDown) { return; } // 忽略沒有配對按下事件的放開事件。
    if (!isDragging) { // 未拖曳時將左鍵點擊解讀為玩家移動指令。
      const bounds = renderer.domElement.getBoundingClientRect(); // 取得滑鼠位置相對於 3D 畫布的基準範圍。
      const localX = event.clientX - bounds.left; // 計算滑鼠在畫布內的水平座標。
      const localY = event.clientY - bounds.top; // 計算滑鼠在畫布內的垂直座標。
      if (!activateStampLabelAt(localX, localY)) { movePlayerToPointer(event); } // 優先處理集章標籤點擊，再檢查一般平台目的地。
    } // 結束單純點擊事件處理。
    isPointerDown = false; // 清除左鍵按住狀態。
    isDragging = false; // 解除攝影機拖曳狀態。
    if (inputCanvas && inputCanvas.hasPointerCapture(event.pointerId)) { inputCanvas.releasePointerCapture(event.pointerId); } // 釋放畫布的滑鼠指標捕捉。
  } // 結束左鍵放開事件處理。

  function handlePointerCancel(event) { // 瀏覽器取消指標操作時清除拖曳狀態。
    isPointerDown = false; // 清除左鍵按住狀態。
    isDragging = false; // 清除攝影機拖曳狀態。
    if (inputCanvas && inputCanvas.hasPointerCapture(event.pointerId)) { inputCanvas.releasePointerCapture(event.pointerId); } // 釋放畫布的滑鼠指標捕捉。
  } // 結束指標取消事件處理。

  function resize(width, height) { // 依視窗尺寸更新渲染器與攝影機長寬比。
    if (!renderer || !camera) { return; } // 尚未初始化時略過尺寸更新。
    renderer.setSize(width, height); // 調整 Three.js 畫布尺寸。
    camera.aspect = width / Math.max(height, 1); // 更新攝影機的畫面長寬比。
    updateCameraFraming(width, height); // 視窗比例改變時重新調整場景取景範圍。
    camera.updateProjectionMatrix(); // 套用新的攝影機投影矩陣。
  } // 結束尺寸更新函式。

  return { init, render, resize, setViewSize, setPlayerInput, setRemotePlayers, getPlayerState, getPlayerNickname, resetRound, getOrbitElevation: () => orbitElevation, getStampLabels, getStampStatus }; // 公開場景繪製、玩家同步、縮放、輸入與集章進度介面。
})(); // 完成 Three.js 場景模組封裝。
