import OBR, { buildImage } from "https://esm.sh/@owlbear-rodeo/sdk";

const BUBBLES_METADATA_ID = "com.owlbear-rodeo-bubbles-extension/metadata";

// Функция для расшифровки скрытых характеристик из поля Description
function parseTokenStats(textString) {
    const stats = {};
    if (!textString) return stats;

    const regex = /([a-zA-Z_]+)\s*=\s*(-?\d+(?:\.\d+)?)/g;
    
    let match;
    while ((match = regex.exec(textString)) !== null) {
        const key = match[1]; 
        const value = parseFloat(match[2]); 
        stats[key] = value;
    }
    
    return stats;
}

// Вспомогательная функция подсчета урона
function calculateDamage(variables) {
    const amount = variables.amount !== undefined ? variables.amount : 0;
    const dice = variables.dice !== undefined ? variables.dice : 0;
    const mod = variables.mod !== undefined ? variables.mod : 0;

    const maxDamage = (amount * dice) + mod;
    const minDamage = amount + mod;

    let currentDamage = 0;
    if (maxDamage >= minDamage) {
        currentDamage = Math.floor(Math.random() * (maxDamage - minDamage + 1)) + minDamage;
    } else {
        currentDamage = minDamage;
    }

    return { currentDamage, minDamage, maxDamage, amount, dice, mod };
}

// Чтение параметра защиты (AC) из метаданных Stat Bubbles for D&D
function getArmorClassInfo(item) {
    const meta = item.metadata?.[BUBBLES_METADATA_ID];
    if (!meta) return null;

    // В Stat Bubbles for D&D ключ называется "armor class", остальные — на случай обновлений
    const possibleKeys = ["armor class", "armorClass", "ac", "armor"];
    for (const key of possibleKeys) {
        if (meta[key] !== undefined && meta[key] !== null && meta[key] !== "") {
            const numValue = Number(meta[key]);
            if (!Number.isNaN(numValue)) {
                return { key, value: numValue };
            }
        }
    }

    return null;
}

// Вспомогательная функция для создания точной копии токена на указанных координатах
function createTokenCopy(sourceToken, position) {
    return buildImage(
        {
            width: sourceToken.image.width,
            height: sourceToken.image.height,
            url: sourceToken.image.url,
            mime: sourceToken.image.mime,
        },
        {
            dpi: sourceToken.grid.dpi,
            offset: {
                x: sourceToken.grid.offset.x,
                y: sourceToken.grid.offset.y
            }
        }
    )
    .position(position)
    .scale({ x: sourceToken.scale.x, y: sourceToken.scale.y })
    .layer(sourceToken.layer || "PROP")
    .name(sourceToken.name)
    .description(sourceToken.description || "")
    .build();
}

// Проверка, есть ли паразит на координатах растения
function hasParasiteAtPosition(allItems, targetToken, dpi) {
    const tolerance = dpi * 0.35;

    return allItems.some((item) => {
        if (item.id === targetToken.id || !item.name) return false;
        if (!item.name.toLowerCase().includes("parasite")) return false;

        const dx = item.position.x - targetToken.position.x;
        const dy = item.position.y - targetToken.position.y;
        return Math.hypot(dx, dy) <= tolerance;
    });
}

// Шанс 8% призвать токен паразита поверх растения
async function trySpawnParasite(position, dpi, alreadyHasParasite) {
    if (alreadyHasParasite) return;

    if (Math.random() < 0.08) {
        const parasiteWidth = 224;
        const parasiteHeight = 224;

        const parasiteToken = buildImage(
            {
                width: parasiteWidth,
                height: parasiteHeight,
                url: new URL("media/parasite.png", window.location.href).href,
                mime: "image/png",
            },
            {
                dpi: dpi,
                offset: { x: parasiteWidth / 2, y: parasiteHeight / 2 }
            }
        )
        .position(position)
        .scale({ x: dpi / parasiteWidth, y: dpi / parasiteHeight })
        .layer("ATTACHMENT")
        .name("parasite")
        .build();

        await OBR.scene.items.addItems([parasiteToken]);
        console.log("Сработал шанс 8%: над растением появился паразит (parasite)!");
    }
}

// Вспомогательная функция проверки роста и гниения (d20)
async function processPlantGrowth(initialToken, dpi, texWidth, texHeight, growConfig, hasParasite) {
    const tokenText = initialToken.description || "";
    const variables = parseTokenStats(tokenText);

    const st = variables.st !== undefined ? variables.st : 0;
    const com = variables.com !== undefined ? variables.com : 0;
    const mod = variables.mod !== undefined ? variables.mod : 0;

    // Если на растении есть паразит, в броске вместо mod используется mod_par = 0
    const mod_par = 0;
    const activeMod = hasParasite ? mod_par : mod;

    // Бросаем st виртуальных кубиков d20 по отдельности
    const rolls = [];
    let rawTotal = 0;

    for (let i = 0; i < st; i++) {
        const roll = Math.floor(Math.random() * 20) + 1;
        rolls.push(roll);
        rawTotal += roll;
    }

    const finalVal = rawTotal + activeMod;

    // Проверяем, выпала ли 1 хотя бы на одном d20
    const isNaturalOne = rolls.includes(1);

    console.log(
        `Попытка роста (${growConfig.label}). Паразит: ${hasParasite ? "ДА (используется mod_par=0)" : "НЕТ"}. Броски d20: [${rolls.join(", ")}] + mod(${activeMod}) = ${finalVal}. Нужно не меньше ${com}`
    );

    // 1. ПРИОРИТЕТНАЯ ПРОВЕРКА: Гниение при выпадении 1 (даже если finalVal >= com)
    if (isNaturalOne) {
        const rottenWidth = 224;
        const rottenHeight = 224;

        const rottenPlant = buildImage(
            {
                width: rottenWidth,
                height: rottenHeight,
                url: new URL("media/rotten_plant.png", window.location.href).href,
                mime: "image/png",
            },
            {
                dpi: dpi,
                offset: { x: rottenWidth / 2, y: rottenHeight / 2 }
            }
        )
        .position(initialToken.position)
        .scale({ x: dpi / rottenWidth, y: dpi / rottenHeight })
        .layer("PROP")
        .name("rotten_plant")
        .build();

        await OBR.scene.items.deleteItems([initialToken.id]);
        await OBR.scene.items.addItems([rottenPlant]);
        console.log(`Критическая неудача (выпала 1 на d20)! ${growConfig.label} сгнило -> rotten_plant`);
        return "rotted";
    }

    // 2. ПРОВЕРКА РОСТА (успех, если выпало больше или равно com)
    if (finalVal >= com) {
        const grownPlant = buildImage(
            {
                width: texWidth,
                height: texHeight,
                url: new URL(growConfig.image, window.location.href).href,
                mime: "image/png",
            },
            {
                dpi: dpi,
                offset: { x: texWidth / 2, y: texHeight / 2 }
            }
        )
        .position(initialToken.position)
        .scale({ x: dpi / texWidth, y: dpi / texHeight })
        .layer("PROP")
        .name(growConfig.name)
        .description(initialToken.description)
        .build();

        await OBR.scene.items.deleteItems([initialToken.id]);
        await OBR.scene.items.addItems([grownPlant]);
        console.log(`Успех! Росток превратился в ${growConfig.name}`);
        return "grown";
    } 
    // 3. ОБЫЧНАЯ НЕУДАЧА (прибавляем +6 к mod в description)
    else {
        const newMod = mod + 6;
        await OBR.scene.items.updateItems([initialToken.id], (items) => {
            for (let item of items) {
                item.description = `st=${st} com=${com} mod=${newMod}`;
            }
        });
        console.log(`Неудача. ${growConfig.label} не хватило очков. Новый mod=${newMod}`);
        return "failed";
    }
}

OBR.onReady(() => {
    // ===================================================================
    // 1. МЕНЮ INTERACT (Бомбы и Катушки Теслы)
    // ===================================================================
    OBR.contextMenu.create({
        id: "tartar-props-boom-menu",
        icons: [
            {
                icon: new URL("media/cursor_outline_icon.png", window.location.href).href,
                label: "Interact",
                filter: {
                    every: [ { key: "type", value: "IMAGE" } ]
                }
            }
        ],
        onClick: async (context) => {
            const initialToken = context.items[0];
            if (!initialToken || !initialToken.name) return;

            const initialName = initialToken.name.toLowerCase();
            const isBomb = initialName.includes("explosion_element_icon");
            const isTesla = initialName.includes("tesla_element_icon_on");

            if (!isBomb && !isTesla) return;

            const allItems = await OBR.scene.items.getItems();
            const dpi = await OBR.scene.grid.getDpi();
            const defaultRadius = dpi * 2.5; 

            // --- ЛОГИКА КАТУШКИ ТЕСЛЫ ---
            if (isTesla) {
                const tokenText = initialToken.description || "";
                const variables = parseTokenStats(tokenText);
                const teslaRadius = variables.radius !== undefined ? (dpi * variables.radius) : defaultRadius;
                
                const { currentDamage } = calculateDamage(variables);

                const imgWidth = 320;  
                const imgHeight = 320; 
                const targetSize = teslaRadius * 2;
                const scaleX = targetSize / imgWidth;
                const scaleY = targetSize / imgHeight;

                const electroSphere = buildImage(
                    {
                        width: imgWidth,
                        height: imgHeight,
                        url: new URL("media/electro_sphere.gif", window.location.href).href,
                        mime: "image/gif", 
                    },
                    {
                        dpi: dpi,
                        offset: { x: imgWidth / 2, y: imgHeight / 2 }
                    }
                )
                .position(initialToken.position)
                .scale({ x: scaleX, y: scaleY })
                .layer("ATTACHMENT")
                .name("Electro Effect")
                .locked(true)
                .build();

                await OBR.scene.items.addItems([electroSphere]);

                setTimeout(async () => {
                    await OBR.scene.items.deleteItems([electroSphere.id]);
                }, 1600);

                const targetsToDamage = [];
                const teslaItemsToDelete = [];
                const teslaItemsToAdd = [];

                for (const item of allItems) {
                    if (item.id === initialToken.id) continue;

                    const itemName = item.name ? item.name.toLowerCase() : "";
                    const dx = item.position.x - initialToken.position.x;
                    const dy = item.position.y - initialToken.position.y;
                    const distance = Math.hypot(dx, dy);

                    if (distance <= teslaRadius) {
                        if (itemName.includes("tesla_element_icon_off")) {
                            teslaItemsToDelete.push(item.id);
                            
                            const texWidth = 320;
                            const texHeight = 320;

                            const newTeslaToken = buildImage(
                                {
                                    width: texWidth,
                                    height: texHeight,
                                    url: new URL("media/tesla_element_icon_on.png", window.location.href).href,
                                    mime: "image/png",
                                },
                                {
                                    dpi: dpi,
                                    offset: { x: texWidth / 2, y: texHeight / 2 }
                                }
                            )
                            .position(item.position)
                            .scale({ x: dpi / texWidth, y: dpi / texHeight })
                            .layer("PROP") 
                            .name("tesla_element_icon_on")
                            .description(item.description) 
                            .build();

                            teslaItemsToAdd.push(newTeslaToken);
                        }
                        else if (item.metadata[BUBBLES_METADATA_ID] !== undefined && item.metadata[BUBBLES_METADATA_ID].health !== undefined) {
                            targetsToDamage.push(item.id);
                        }
                    }
                }

                if (targetsToDamage.length > 0) {
                    await OBR.scene.items.updateItems(targetsToDamage, (tokensToUpdate) => {
                        for (let t of tokensToUpdate) {
                            let currentHp = t.metadata[BUBBLES_METADATA_ID].health;
                            currentHp = currentHp - currentDamage;
                            if (currentHp < 0) currentHp = 0;
                            t.metadata[BUBBLES_METADATA_ID].health = currentHp;
                        }
                    });
                }

                if (teslaItemsToDelete.length > 0) {
                    await OBR.scene.items.deleteItems(teslaItemsToDelete);
                }
                if (teslaItemsToAdd.length > 0) {
                    await OBR.scene.items.addItems(teslaItemsToAdd);
                }
                return;
            }

            // --- ЛОГИКА ВЗРЫВНОЙ БОЧКИ ---
            const itemsToDelete = new Set(); 
            const explosionsToAdd = [];
            const explosionQueue = [initialToken];

            while (explosionQueue.length > 0) {
                const currentBomb = explosionQueue.shift();

                if (itemsToDelete.has(currentBomb.id)) continue;
                itemsToDelete.add(currentBomb.id);

                const tokenText = currentBomb.description || ""; 
                const variables = parseTokenStats(tokenText);
                const bombRadius = variables.radius !== undefined ? (dpi * variables.radius) : defaultRadius;
                
                const { currentDamage } = calculateDamage(variables);

                const imgWidth = 306;  
                const imgHeight = 306; 
                const targetSize = bombRadius * 2; 
                const scaleX = targetSize / imgWidth;
                const scaleY = targetSize / imgHeight;

                const fireSphere = buildImage(
                    {
                        width: imgWidth,
                        height: imgHeight,
                        url: new URL("media/fire_sphere.png", window.location.href).href,
                        mime: "image/png",
                    },
                    { 
                        dpi: dpi, 
                        offset: { x: imgWidth / 2, y: imgHeight / 2 } 
                    }
                )
                .position(currentBomb.position)
                .scale({ x: scaleX, y: scaleY }) 
                .layer("ATTACHMENT")
                .name("Fire Effect")
                .locked(true) 
                .build();

                explosionsToAdd.push(fireSphere);
                for (const item of allItems) {
                    if (itemsToDelete.has(item.id)) continue;

                    const itemName = item.name ? item.name.toLowerCase() : "";
                    const dx = item.position.x - currentBomb.position.x;
                    const dy = item.position.y - currentBomb.position.y;
                    const distance = Math.hypot(dx, dy);

                    if (distance <= bombRadius) {
                        if (itemName.includes("explosion_element_icon")) {
                            explosionQueue.push(item);
                        } 
                        else if (itemName.includes("cube_icon") || itemName.includes("cube_icon_on_wheels")) {
                            itemsToDelete.add(item.id);
                        }
                        else {
                            if (item.metadata[BUBBLES_METADATA_ID] !== undefined && item.metadata[BUBBLES_METADATA_ID].health !== undefined) {
                                OBR.scene.items.updateItems([item.id], (tokensToUpdate) => {
                                    for (let t of tokensToUpdate) {
                                        let currentHp = t.metadata[BUBBLES_METADATA_ID].health;
                                        currentHp = currentHp - currentDamage;
                                        if (currentHp < 0) currentHp = 0; 
                                        t.metadata[BUBBLES_METADATA_ID].health = currentHp;
                                    }
                                });
                            }
                        }
                    }
                }
            }
            await OBR.scene.items.deleteItems(Array.from(itemsToDelete));
            await OBR.scene.items.addItems(explosionsToAdd);
        }
    });

    // ===================================================================
    // 2. МЕНЮ GROW (Садоводство: Бамбук, Алоэ, Плесень, Терновник)
    // ===================================================================
    OBR.contextMenu.create({
        id: "tartar-props-grow-menu",
        icons: [
            {
                icon: new URL("media/grow_icon.png", window.location.href).href,
                label: "Grow",
                filter: {
                    every: [ { key: "type", value: "IMAGE" } ]
                }
            }
        ],
        onClick: async (context) => {
            const initialToken = context.items[0];
            if (!initialToken || !initialToken.name) return;

            const initialName = initialToken.name.toLowerCase();
            const isBlackMold = initialName.includes("black_mold") || initialName.includes("черная плесень");
            const isBloodThorn = initialName.includes("blood_thorn") || initialName.includes("кровавый терновник");
            const standardPlants = ["bamboo", "bamboo_young", "aloe", "aloe_young"];

            if (!standardPlants.includes(initialName) && !isBlackMold && !isBloodThorn) return;

            const allItems = await OBR.scene.items.getItems();
            const dpi = await OBR.scene.grid.getDpi();

            // --- ЧЕРНАЯ ПЛЕСЕНЬ (заражает соседние young-растения) ---
            if (isBlackMold) {
                const neighborRadius = dpi * 1.5;
                const itemsToDelete = [];
                const copiesToAdd = [];

                for (const item of allItems) {
                    if (item.id === initialToken.id || item.type !== "IMAGE" || !item.name) continue;

                    const itemName = item.name.toLowerCase();
                    if (!itemName.includes("young")) continue;

                    const dx = item.position.x - initialToken.position.x;
                    const dy = item.position.y - initialToken.position.y;
                    const distance = Math.hypot(dx, dy);

                    if (distance <= neighborRadius) {
                        itemsToDelete.push(item.id);
                        copiesToAdd.push(createTokenCopy(initialToken, item.position));
                    }
                }

                if (itemsToDelete.length > 0) {
                    await OBR.scene.items.deleteItems(itemsToDelete);
                    await OBR.scene.items.addItems(copiesToAdd);
                    console.log(`Черная плесень заразила соседних ростков: ${copiesToAdd.length}`);
                } else {
                    console.log("Черная плесень: рядом нет молодых растений (young).");
                }
                return;
            }

            // --- КРОВАВЫЙ ТЕРНОВНИК (d20 > 10 -> копия на случайной свободной соседней клетке) ---
            if (isBloodThorn) {
                const roll = Math.floor(Math.random() * 20) + 1;
                console.log(`Кровавый терновник: бросок d20 = ${roll} (нужно больше 10)`);

                if (roll <= 10) {
                    console.log("Кровавый терновник не разросся.");
                    return;
                }

                const neighborOffsets = [
                    { dx: -1, dy: -1 }, { dx: 0, dy: -1 }, { dx: 1, dy: -1 },
                    { dx: -1, dy:  0 },                    { dx: 1, dy:  0 },
                    { dx: -1, dy:  1 }, { dx: 0, dy:  1 }, { dx: 1, dy:  1 }
                ];

                const blockingLayers = ["PROP", "CHARACTER", "MOUNT"];
                const nearbyBlockers = allItems.filter((item) => {
                    if (item.id === initialToken.id) return false;
                    if (!blockingLayers.includes(item.layer)) return false;

                    const dist = Math.hypot(
                        item.position.x - initialToken.position.x,
                        item.position.y - initialToken.position.y
                    );
                    return dist <= dpi * 5;
                });

                const blockerBounds = [];
                for (const item of nearbyBlockers) {
                    blockerBounds.push(await OBR.scene.items.getItemBounds([item.id]));
                }

                const freeCells = [];
                for (const { dx, dy } of neighborOffsets) {
                    const cellX = initialToken.position.x + dx * dpi;
                    const cellY = initialToken.position.y + dy * dpi;

                    const isOccupied = blockerBounds.some((b) =>
                        cellX > b.min.x && cellX < b.max.x &&
                        cellY > b.min.y && cellY < b.max.y
                    );

                    if (!isOccupied) {
                        freeCells.push({ x: cellX, y: cellY });
                    }
                }

                if (freeCells.length > 0) {
                    const randomCell = freeCells[Math.floor(Math.random() * freeCells.length)];
                    const thornCopy = createTokenCopy(initialToken, randomCell);
                    await OBR.scene.items.addItems([thornCopy]);
                    console.log(`Кровавый терновник разросся! Свободных клеток было: ${freeCells.length}`);
                } else {
                    console.log("Кровавый терновник: вокруг нет свободных клеток.");
                }
                return;
            }

            // --- ОБЫЧНЫЕ РАСТЕНИЯ (Бамбук и Алоэ) ---
            const hasParasite = hasParasiteAtPosition(allItems, initialToken, dpi);
            const texWidth = 224;
            const texHeight = 224;

            // --- БАМБУК ---
            if (initialName === "bamboo") {
                const bambooYoung = buildImage(
                    {
                        width: texWidth,
                        height: texHeight,
                        url: new URL("media/bamboo_young.png", window.location.href).href,
                        mime: "image/png",
                    },
                    {
                        dpi: dpi,
                        offset: { x: texWidth / 2, y: texHeight / 2 }
                    }
                )
                .position(initialToken.position)
                .scale({ x: dpi / texWidth, y: dpi / texHeight })
                .layer("PROP")
                .name("bamboo_young")
                .description("st=3 com=35 mod=0")
                .build();

                await OBR.scene.items.deleteItems([initialToken.id]);
                await OBR.scene.items.addItems([bambooYoung]);
                console.log("Посажен росток: bamboo_young");

                await trySpawnParasite(initialToken.position, dpi, hasParasite);
                return;
            }

            if (initialName === "bamboo_young") {
                const result = await processPlantGrowth(initialToken, dpi, texWidth, texHeight, {
                    label: "Бамбук",
                    name: "bamboo_grow",
                    image: "media/bamboo_grow.png"
                }, hasParasite);

                if (result !== "rotted") {
                    await trySpawnParasite(initialToken.position, dpi, hasParasite);
                }
                return;
            }

            // --- АЛОЭ ---
            if (initialName === "aloe") {
                const aloeYoung = buildImage(
                    {
                        width: texWidth,
                        height: texHeight,
                        url: new URL("media/aloe_young.png", window.location.href).href,
                        mime: "image/png",
                    },
                    {
                        dpi: dpi,
                        offset: { x: texWidth / 2, y: texHeight / 2 }
                    }
                )
                .position(initialToken.position)
                .scale({ x: dpi / texWidth, y: dpi / texHeight })
                .layer("PROP")
                .name("aloe_young")
                .description("st=3 com=15 mod=0")
                .build();

                await OBR.scene.items.deleteItems([initialToken.id]);
                await OBR.scene.items.addItems([aloeYoung]);
                console.log("Посажен росток: aloe_young");

                await trySpawnParasite(initialToken.position, dpi, hasParasite);
                return;
            }

            if (initialName === "aloe_young") {
                const result = await processPlantGrowth(initialToken, dpi, texWidth, texHeight, {
                    label: "Алоэ",
                    name: "aloe_grow",
                    image: "media/aloe_grow.png"
                }, hasParasite);

                if (result !== "rotted") {
                    await trySpawnParasite(initialToken.position, dpi, hasParasite);
                }
                return;
            }
        }
    });

    // ===================================================================
    // 3. АВТОПОСАДКА СЕМЯН (соприкосновение с plant_pot_icon)
    // ===================================================================
    const SEED_CONFIG = {
        "bamboo_shoot": {
            name: "bamboo_young",
            image: "media/bamboo_young.png",
            description: "st=1 com=35 mod=0"
        },
        "aloe_seeds": {
            name: "aloe_young",
            image: "media/aloe_young.png",
            description: "st=1 com=15 mod=0"
        }
    };

    let isPlanting = false;
    const processedPotIds = new Set();

    OBR.scene.items.onChange(async (items) => {
        if (isPlanting || !items || items.length === 0) return;

        const pots = [];
        const seeds = [];

        for (const item of items) {
            if (item.type !== "IMAGE" || !item.name) continue;
            const itemName = item.name.toLowerCase();

            if (itemName.includes("plant_pot_icon") && !processedPotIds.has(item.id)) {
                pots.push(item);
            } else {
                for (const seedKey of Object.keys(SEED_CONFIG)) {
                    if (itemName.includes(seedKey)) {
                        seeds.push({ item, config: SEED_CONFIG[seedKey] });
                        break;
                    }
                }
            }
        }

        if (pots.length === 0 || seeds.length === 0) return;

        const role = await OBR.player.getRole();
        if (role !== "GM") return;

        isPlanting = true;
        try {
            const dpi = await OBR.scene.grid.getDpi();
            const youngTexWidth = 224;
            const youngTexHeight = 224;

            const potBoundsMap = new Map();
            for (const pot of pots) {
                potBoundsMap.set(pot.id, await OBR.scene.items.getItemBounds([pot.id]));
            }

            const itemsToDelete = [];
            const itemsToAdd = [];
            const usedPotIds = new Set();

            for (const { item: seed, config } of seeds) {
                const seedBounds = await OBR.scene.items.getItemBounds([seed.id]);

                const marginX = seedBounds.width * 0.1;
                const marginY = seedBounds.height * 0.1;

                for (const pot of pots) {
                    if (usedPotIds.has(pot.id)) continue;

                    const potBounds = potBoundsMap.get(pot.id);

                    const isTouching =
                        (seedBounds.min.x + marginX) < potBounds.max.x &&
                        (seedBounds.max.x - marginX) > potBounds.min.x &&
                        (seedBounds.min.y + marginY) < potBounds.max.y &&
                        (seedBounds.max.y - marginY) > potBounds.min.y;

                    if (isTouching) {
                        usedPotIds.add(pot.id);
                        processedPotIds.add(pot.id);
                        setTimeout(() => processedPotIds.delete(pot.id), 5000);

                        itemsToDelete.push(pot.id, seed.id);

                        const potCenter = {
                            x: (potBounds.min.x + potBounds.max.x) / 2,
                            y: (potBounds.min.y + potBounds.max.y) / 2
                        };

                        const youngPlant = buildImage(
                            {
                                width: youngTexWidth,
                                height: youngTexHeight,
                                url: new URL(config.image, window.location.href).href,
                                mime: "image/png",
                            },
                            {
                                dpi: dpi,
                                offset: { x: youngTexWidth / 2, y: youngTexHeight / 2 }
                            }
                        )
                        .position(potCenter)
                        .scale({ x: dpi / youngTexWidth, y: dpi / youngTexHeight })
                        .layer("PROP")
                        .name(config.name)
                        .description(config.description)
                        .build();

                        itemsToAdd.push(youngPlant);
                        console.log(`Автопосадка: ${seed.name} -> ${config.name}`);
                        break;
                    }
                }
            }

            if (itemsToDelete.length > 0) {
                await OBR.scene.items.deleteItems(itemsToDelete);
            }
            if (itemsToAdd.length > 0) {
                await OBR.scene.items.addItems(itemsToAdd);
            }
        } catch (err) {
            console.error("Ошибка автопосадки семян:", err);
        } finally {
            isPlanting = false;
        }
    });

    // ===================================================================
    // 4. СНИЖЕНИЕ ЗАЩИТЫ ПРИ СОПРИКОСНОВЕНИИ (burn_effect_icon_high)
    // ===================================================================
    let isProcessingBurn = false;
    const processedBurnIds = new Set();

    OBR.scene.items.onChange(async (items) => {
        if (isProcessingBurn || !items || items.length === 0) return;

        const burnTokens = [];
        const armoredTargets = [];

        for (const item of items) {
            if (item.type !== "IMAGE") continue;

            const itemName = item.name ? item.name.toLowerCase() : "";
            if (itemName.includes("burn_effect_icon_high")) {
                if (!processedBurnIds.has(item.id)) {
                    burnTokens.push(item);
                }
                continue;
            }

            const acInfo = getArmorClassInfo(item);
            if (acInfo && acInfo.value > 0) {
                armoredTargets.push({ item, acKey: acInfo.key, remainingAc: acInfo.value });
            }
        }

        if (burnTokens.length === 0 || armoredTargets.length === 0) return;

        // Срабатывает только у GM, чтобы в комнате с несколькими игроками защита не снялась дважды
        const role = await OBR.player.getRole();
        if (role !== "GM") return;

        isProcessingBurn = true;
        try {
            const targetBoundsMap = new Map();
            for (const target of armoredTargets) {
                targetBoundsMap.set(target.item.id, await OBR.scene.items.getItemBounds([target.item.id]));
            }

            const burnsToDelete = [];
            const targetReductions = new Map(); // targetId -> { key, amount }

            for (const burn of burnTokens) {
                const burnBounds = await OBR.scene.items.getItemBounds([burn.id]);

                // Небольшой внутренний отступ (10%), чтобы токены на соседних клетках не срабатывали случайно
                const marginX = burnBounds.width * 0.1;
                const marginY = burnBounds.height * 0.1;

                for (const target of armoredTargets) {
                    if (target.remainingAc <= 0) continue;

                    const targetBounds = targetBoundsMap.get(target.item.id);

                    const isTouching =
                        (burnBounds.min.x + marginX) < targetBounds.max.x &&
                        (burnBounds.max.x - marginX) > targetBounds.min.x &&
                        (burnBounds.min.y + marginY) < targetBounds.max.y &&
                        (burnBounds.max.y - marginY) > targetBounds.min.y;

                    if (isTouching) {
                        processedBurnIds.add(burn.id);
                        setTimeout(() => processedBurnIds.delete(burn.id), 5000);

                        burnsToDelete.push(burn.id);
                        target.remainingAc -= 1;

                        const existing = targetReductions.get(target.item.id);
                        if (existing) {
                            existing.amount += 1;
                        } else {
                            targetReductions.set(target.item.id, { key: target.acKey, amount: 1 });
                        }

                        console.log(
                            `Эффект ${burn.name} снизил защиту (${target.acKey}) у ${target.item.name || "Без имени"} на 1!`
                        );
                        break; // Один токен эффекта расходуется на одну цель
                    }
                }
            }

            if (targetReductions.size > 0) {
                const targetIds = Array.from(targetReductions.keys());
                await OBR.scene.items.updateItems(targetIds, (tokensToUpdate) => {
                    for (const t of tokensToUpdate) {
                        const info = targetReductions.get(t.id);
                        if (!info || !t.metadata[BUBBLES_METADATA_ID]) continue;

                        const currentAc = Number(t.metadata[BUBBLES_METADATA_ID][info.key]);
                        if (!Number.isNaN(currentAc) && currentAc > 0) {
                            t.metadata[BUBBLES_METADATA_ID][info.key] = Math.max(0, currentAc - info.amount);
                        }
                    }
                });
            }

            if (burnsToDelete.length > 0) {
                await OBR.scene.items.deleteItems(burnsToDelete);
            }
        } catch (err) {
            console.error("Ошибка обработки burn_effect_icon_high:", err);
        } finally {
            isProcessingBurn = false;
        }
    });
});