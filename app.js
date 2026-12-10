import OBR, { buildImage } from "https://esm.sh/@owlbear-rodeo/sdk";

const BUBBLES_METADATA_ID = "com.owlbear-rodeo-bubbles-extension/metadata";

// Исключённые токены-оверлеи (не двигаются и не мешают другим иконкам)
const EXCLUDED_STACK_ATTACHMENTS = [
    "in_shadow_token",
    "charming_token",
    "sleepy_effect_token",
    "stress_effect_token"
];

// Все иконки эффектов, которые должны автоматически сдвигаться при наложении
const STACKABLE_EFFECT_ATTACHMENTS = [
    "aim_effect_icon_high",
    "arrmor_icon_high",
    "armor_icon_high",
    "bleeding_effect_icon_high",
    "blindness_effect_icon_high",
    "burn_effect_icon_high",
    "charming_effect_icon_high",
    "dexterity_effect_icon_high",
    "electrified_effect_icon_high",
    "in_shadow_effect_icon_high",
    "poisoned_icon",
    "pressur_effect_icon_high",
    "pressure_effect_icon_high",
    "prone_effect_icon_high",
    "provocation_effect_icon_high",
    "regen_icon_high",
    "sleepy_effect_icon_high",
    "stress_effect_icon_high",
    "stupefaction_effect_icon_hight",
    "stupefaction_effect_icon_high",
    "vulnerability_effect_icon_high"
];

// Проверяет, участвует ли аттачмент в автосдвиге
function isStackableEffectAttachment(item) {
    if (!item || item.type !== "IMAGE" || !item.name) return false;
    const name = item.name.toLowerCase();

    if (EXCLUDED_STACK_ATTACHMENTS.some((ex) => name.includes(ex))) {
        return false;
    }

    return STACKABLE_EFFECT_ATTACHMENTS.some((allowed) => name.includes(allowed));
}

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

// Чтение сохраненной защиты из поля Description (поддерживает "ac=15" и просто "15")
function parseSavedAc(description) {
    if (!description) return null;

    const stats = parseTokenStats(description);
    if (stats.ac !== undefined && !Number.isNaN(stats.ac)) {
        return stats.ac;
    }

    const trimmed = description.trim();
    if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
        return parseFloat(trimmed);
    }

    return null;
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
    const meta = item?.metadata?.[BUBBLES_METADATA_ID];
    if (!meta) return null;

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

    const mod_par = 0;
    const activeMod = hasParasite ? mod_par : mod;

    const rolls = [];
    let rawTotal = 0;

    for (let i = 0; i < st; i++) {
        const roll = Math.floor(Math.random() * 20) + 1;
        rolls.push(roll);
        rawTotal += roll;
    }

    const finalVal = rawTotal + activeMod;
    const isNaturalOne = rolls.includes(1);

    console.log(
        `Попытка роста (${growConfig.label}). Паразит: ${hasParasite ? "ДА (используется mod_par=0)" : "НЕТ"}. Броски d20: [${rolls.join(", ")}] + mod(${activeMod}) = ${finalVal}. Нужно не меньше ${com}`
    );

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
    } else {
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

OBR.onReady(async () => {
    // Трекер активных аттачментов уязвимости: vulnId -> { targetId, originalAc, acKey, wasReduced }
    const activeVulnerabilities = new Map();

    // Трекер координат токенов с эффектом электризации: targetId -> { x, y, remainder }
    const electrifiedTargets = new Map();

    // Трекеры автосдвига аттачментов эффектов
    const knownAttachmentParents = new Map(); // itemId -> attachedTo
    const attachmentTimestamps = new Map();   // itemId -> время привязки (мс)
    const stackWatchUntil = new Map();        // itemId -> до какого времени проверять (мс)

    // Синхронизация состояния сцены при загрузке или смене карты
    async function syncSceneState() {
        activeVulnerabilities.clear();
        electrifiedTargets.clear();
        knownAttachmentParents.clear();
        attachmentTimestamps.clear();
        stackWatchUntil.clear();

        const items = await OBR.scene.items.getItems();
        const itemsById = new Map(items.map((item) => [item.id, item]));

        for (const item of items) {
            if (item.type !== "IMAGE" || !item.name) continue;
            const lowerName = item.name.toLowerCase();

            // Запоминаем уже привязанные иконки эффектов (чтобы не двигались при загрузке)
            if (isStackableEffectAttachment(item)) {
                knownAttachmentParents.set(item.id, item.attachedTo || null);
                if (item.attachedTo) {
                    attachmentTimestamps.set(item.id, 0);
                }
            }

            // Запоминаем уже висящие уязвимости
            if (item.attachedTo && lowerName.includes("vulnerability_effect_icon_high")) {
                const savedAc = parseSavedAc(item.description);
                const target = itemsById.get(item.attachedTo);
                const acInfo = getArmorClassInfo(target);

                if (savedAc !== null && target && acInfo) {
                    activeVulnerabilities.set(item.id, {
                        targetId: target.id,
                        originalAc: savedAc,
                        acKey: acInfo.key,
                        wasReduced: savedAc > 1
                    });
                }
            }

            // Запоминаем текущие позиции токенов с уже висящей электризацией
            if (item.attachedTo && lowerName.includes("electrified_effect_icon_high")) {
                const target = itemsById.get(item.attachedTo);
                if (target) {
                    electrifiedTargets.set(target.id, {
                        x: target.position.x,
                        y: target.position.y,
                        remainder: 0
                    });
                }
            }
        }
    }

    if (await OBR.scene.isReady()) {
        await syncSceneState();
    }
    OBR.scene.onReadyChange(async (isReady) => {
        if (isReady) {
            await syncSceneState();
        } else {
            activeVulnerabilities.clear();
            electrifiedTargets.clear();
            knownAttachmentParents.clear();
            attachmentTimestamps.clear();
            stackWatchUntil.clear();
        }
    });

    // ===================================================================
    // 1. МЕНЮ INTERACT (Бомбы, Катушки Теслы, Уязвимость, Кровотечение)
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
            const isVulnerability = initialName.includes("vulnerability_effect_icon_high");
            const isBleeding = initialName.includes("bleeding_effect_icon_high");

            if (!isBomb && !isTesla && !isVulnerability && !isBleeding) return;

            const allItems = await OBR.scene.items.getItems();

            // --- ЛОГИКА СНЯТИЯ УЯЗВИМОСТИ ЧЕРЕЗ INTERACT ---
            if (isVulnerability) {
                const savedAc = parseSavedAc(initialToken.description);
                const parentToken = initialToken.attachedTo
                    ? allItems.find((item) => item.id === initialToken.attachedTo)
                    : null;

                activeVulnerabilities.delete(initialToken.id);

                if (parentToken && savedAc !== null) {
                    const acInfo = getArmorClassInfo(parentToken);
                    if (acInfo) {
                        await OBR.scene.items.updateItems([parentToken.id], (tokensToUpdate) => {
                            for (const t of tokensToUpdate) {
                                if (t.metadata?.[BUBBLES_METADATA_ID]) {
                                    t.metadata[BUBBLES_METADATA_ID][acInfo.key] = savedAc;
                                }
                            }
                        });
                        console.log(
                            `Уязвимость снята через Interact: защита ${parentToken.name || "Без имени"} возвращена к ${savedAc}`
                        );
                    }
                }

                await OBR.scene.items.deleteItems([initialToken.id]);
                return;
            }

            // --- ЛОГИКА КРОВОТЕЧЕНИЯ ЧЕРЕЗ INTERACT ---
            if (isBleeding) {
                if (!initialToken.attachedTo) {
                    console.log("Кровотечение ни к какому токену не привязано.");
                    return;
                }

                const parentToken = allItems.find((item) => item.id === initialToken.attachedTo);
                const parentMeta = parentToken?.metadata?.[BUBBLES_METADATA_ID];

                if (!parentToken || !parentMeta || parentMeta.health === undefined) {
                    console.log("У родительского токена нет параметра здоровья (Stat Bubbles).");
                    return;
                }

                const bleedDamage = Math.floor(Math.random() * 4) + 1;

                await OBR.scene.items.updateItems([parentToken.id], (tokensToUpdate) => {
                    for (const t of tokensToUpdate) {
                        let currentHp = Number(t.metadata[BUBBLES_METADATA_ID].health);
                        if (!Number.isNaN(currentHp)) {
                            currentHp = Math.max(0, currentHp - bleedDamage);
                            t.metadata[BUBBLES_METADATA_ID].health = currentHp;
                        }
                    }
                });

                await OBR.scene.items.deleteItems([initialToken.id]);
                console.log(
                    `Кровотечение нанесло ${bleedDamage} урона токену ${parentToken.name || "Без имени"} и исчезло.`
                );
                return;
            }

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

            // --- ЧЕРНАЯ ПЛЕСЕНЬ ---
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

            // --- КРОВАВЫЙ ТЕРНОВНИК ---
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

        const role = await OBR.player.getRole();
        if (role !== "GM") return;

        isProcessingBurn = true;
        try {
            const targetBoundsMap = new Map();
            for (const target of armoredTargets) {
                targetBoundsMap.set(target.item.id, await OBR.scene.items.getItemBounds([target.item.id]));
            }

            const burnsToDelete = [];
            const targetReductions = new Map();

            for (const burn of burnTokens) {
                const burnBounds = await OBR.scene.items.getItemBounds([burn.id]);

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
                        break;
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

    // ===================================================================
    // 5. АТТАЧМЕНТ УЯЗВИМОСТИ (vulnerability_effect_icon_high)
    // ===================================================================
    let isProcessingVulnerability = false;
    let pendingVulnerabilityItems = null;

    async function handleVulnerabilityChange(items) {
        if (!items) return;
        if (isProcessingVulnerability) {
            pendingVulnerabilityItems = items;
            return;
        }

        const role = await OBR.player.getRole();
        if (role !== "GM") return;

        isProcessingVulnerability = true;
        try {
            const itemsById = new Map(items.map((item) => [item.id, item]));
            const targetAcUpdates = new Map();
            const vulnDescUpdates = new Map();

            for (const [vulnId, record] of Array.from(activeVulnerabilities.entries())) {
                const currentVuln = itemsById.get(vulnId);
                const wasDeleted = !currentVuln;
                const wasDetachedOrMoved = currentVuln && currentVuln.attachedTo !== record.targetId;

                if (wasDeleted || wasDetachedOrMoved) {
                    activeVulnerabilities.delete(vulnId);

                    const oldTarget = itemsById.get(record.targetId);
                    if (oldTarget && record.wasReduced) {
                        targetAcUpdates.set(record.targetId, {
                            key: record.acKey,
                            value: record.originalAc
                        });
                        console.log(
                            `Уязвимость удалена/отвязана: защита ${oldTarget.name || "Без имени"} восстановлена до ${record.originalAc}`
                        );
                    }

                    if (currentVuln && !currentVuln.attachedTo && currentVuln.description) {
                        vulnDescUpdates.set(vulnId, "");
                    }
                }
            }

            for (const item of items) {
                if (item.type !== "IMAGE" || !item.name || !item.attachedTo) continue;
                if (!item.name.toLowerCase().includes("vulnerability_effect_icon_high")) continue;
                if (activeVulnerabilities.has(item.id)) continue;

                const target = itemsById.get(item.attachedTo);
                if (!target) continue;

                const acInfo = getArmorClassInfo(target);
                if (!acInfo) continue;

                const alreadySavedAc = parseSavedAc(item.description);
                if (alreadySavedAc !== null && !vulnDescUpdates.has(item.id)) {
                    activeVulnerabilities.set(item.id, {
                        targetId: target.id,
                        originalAc: alreadySavedAc,
                        acKey: acInfo.key,
                        wasReduced: alreadySavedAc > 1
                    });
                    continue;
                }

                const originalAc = acInfo.value;
                const shouldReduce = originalAc > 1;
                const reducedAc = shouldReduce ? Math.ceil(originalAc / 2) : originalAc;

                activeVulnerabilities.set(item.id, {
                    targetId: target.id,
                    originalAc: originalAc,
                    acKey: acInfo.key,
                    wasReduced: shouldReduce
                });

                vulnDescUpdates.set(item.id, `ac=${originalAc}`);

                if (shouldReduce) {
                    targetAcUpdates.set(target.id, {
                        key: acInfo.key,
                        value: reducedAc
                    });
                    console.log(
                        `Уязвимость наложена на ${target.name || "Без имени"}: защита ${originalAc} -> ${reducedAc}`
                    );
                } else {
                    console.log(
                        `Уязвимость наложена на ${target.name || "Без имени"}: защита ${originalAc} (не больше 1, без изменений)`
                    );
                }
            }

            if (targetAcUpdates.size > 0) {
                await OBR.scene.items.updateItems(Array.from(targetAcUpdates.keys()), (tokensToUpdate) => {
                    for (const t of tokensToUpdate) {
                        const update = targetAcUpdates.get(t.id);
                        if (update && t.metadata?.[BUBBLES_METADATA_ID]) {
                            t.metadata[BUBBLES_METADATA_ID][update.key] = update.value;
                        }
                    }
                });
            }

            if (vulnDescUpdates.size > 0) {
                await OBR.scene.items.updateItems(Array.from(vulnDescUpdates.keys()), (tokensToUpdate) => {
                    for (const t of tokensToUpdate) {
                        const newDesc = vulnDescUpdates.get(t.id);
                        if (newDesc !== undefined) {
                            t.description = newDesc;
                        }
                    }
                });
            }
        } catch (err) {
            console.error("Ошибка обработки vulnerability_effect_icon_high:", err);
        } finally {
            isProcessingVulnerability = false;
            if (pendingVulnerabilityItems) {
                const nextItems = pendingVulnerabilityItems;
                pendingVulnerabilityItems = null;
                handleVulnerabilityChange(nextItems);
            }
        }
    }

    OBR.scene.items.onChange((items) => {
        handleVulnerabilityChange(items);
    });

    // ===================================================================
    // 6. АВТОСДВИГ АТТАЧМЕНТОВ ЭФФЕКТОВ ПРИ НАЛОЖЕНИИ (окно 1.5 сек)
    // ===================================================================
    const STACK_WATCH_DURATION_MS = 1500;
    const STACK_SHIFT_CELLS = 0.5;
    const STACK_OVERLAP_CELLS = 0.45;

    let isProcessingStacking = false;
    let pendingStackItems = null;

    async function handleAttachmentStacking(items) {
        if (!items) return;
        if (isProcessingStacking) {
            pendingStackItems = items;
            return;
        }

        const role = await OBR.player.getRole();
        if (role !== "GM") return;

        isProcessingStacking = true;
        try {
            const now = Date.now();
            const currentIds = new Set(items.map((item) => item.id));

            for (const trackedId of Array.from(knownAttachmentParents.keys())) {
                if (!currentIds.has(trackedId)) {
                    knownAttachmentParents.delete(trackedId);
                    attachmentTimestamps.delete(trackedId);
                    stackWatchUntil.delete(trackedId);
                }
            }

            const byParent = new Map();
            let newlyAttachedFound = false;

            for (const item of items) {
                if (!isStackableEffectAttachment(item)) continue;

                const currentParent = item.attachedTo || null;
                const previousParent = knownAttachmentParents.get(item.id) || null;

                if (currentParent && currentParent !== previousParent) {
                    knownAttachmentParents.set(item.id, currentParent);
                    attachmentTimestamps.set(item.id, now);
                    stackWatchUntil.set(item.id, now + STACK_WATCH_DURATION_MS);
                    newlyAttachedFound = true;
                } else if (!currentParent) {
                    knownAttachmentParents.set(item.id, null);
                    attachmentTimestamps.delete(item.id);
                    stackWatchUntil.delete(item.id);
                }

                if (currentParent) {
                    if (!byParent.has(currentParent)) {
                        byParent.set(currentParent, []);
                    }
                    byParent.get(currentParent).push(item);
                }
            }

            const activeWatchedIds = new Set();
            for (const [id, deadline] of Array.from(stackWatchUntil.entries())) {
                if (now > deadline) {
                    stackWatchUntil.delete(id);
                } else {
                    activeWatchedIds.add(id);
                }
            }

            if (activeWatchedIds.size === 0) return;

            const dpi = await OBR.scene.grid.getDpi();
            const stepY = dpi * STACK_SHIFT_CELLS;
            const overlapThreshold = dpi * STACK_OVERLAP_CELLS;
            const maxShiftSteps = 12;

            const positionShifts = new Map();

            for (const [, siblings] of byParent.entries()) {
                if (siblings.length < 2) continue;

                const watchedInGroup = siblings.filter((s) => activeWatchedIds.has(s.id));
                if (watchedInGroup.length === 0) continue;

                const centers = new Map();
                for (const s of siblings) {
                    const bounds = await OBR.scene.items.getItemBounds([s.id]);
                    centers.set(s.id, { x: bounds.center.x, y: bounds.center.y });
                }

                watchedInGroup.sort((a, b) => {
                    const timeA = attachmentTimestamps.get(a.id) ?? 0;
                    const timeB = attachmentTimestamps.get(b.id) ?? 0;
                    if (timeA !== timeB) return timeA - timeB;
                    return a.id.localeCompare(b.id);
                });

                for (const item of watchedInGroup) {
                    const myTime = attachmentTimestamps.get(item.id) ?? now;
                    const myCenter = centers.get(item.id);
                    let candidateY = myCenter.y;
                    let stepsMoved = 0;

                    const olderSiblings = siblings.filter((other) => {
                        if (other.id === item.id) return false;
                        const otherTime = attachmentTimestamps.get(other.id) ?? 0;
                        if (otherTime < myTime) return true;
                        if (otherTime === myTime && other.id < item.id) return true;
                        return false;
                    });

                    while (stepsMoved < maxShiftSteps) {
                        const overlaps = olderSiblings.some((other) => {
                            const otherCenter = centers.get(other.id);
                            return (
                                Math.abs(myCenter.x - otherCenter.x) < overlapThreshold &&
                                Math.abs(candidateY - otherCenter.y) < overlapThreshold
                            );
                        });

                        if (!overlaps) break;

                        candidateY -= stepY;
                        stepsMoved += 1;
                    }

                    if (stepsMoved > 0) {
                        const deltaY = -(stepsMoved * stepY);
                        positionShifts.set(item.id, deltaY);
                        centers.set(item.id, { x: myCenter.x, y: candidateY });
                        console.log(
                            `Автосдвиг: ${item.name} поднят вверх на ${stepsMoved * STACK_SHIFT_CELLS} кл.`
                        );
                    }
                }
            }

            if (positionShifts.size > 0) {
                await OBR.scene.items.updateItems(Array.from(positionShifts.keys()), (tokensToUpdate) => {
                    for (const t of tokensToUpdate) {
                        const deltaY = positionShifts.get(t.id);
                        if (deltaY) {
                            t.position = {
                                x: t.position.x,
                                y: t.position.y + deltaY
                            };
                        }
                    }
                });
            }

            if (newlyAttachedFound) {
                setTimeout(async () => {
                    if (stackWatchUntil.size > 0 && await OBR.scene.isReady()) {
                        const freshItems = await OBR.scene.items.getItems();
                        handleAttachmentStacking(freshItems);
                    }
                }, 350);
            }
        } catch (err) {
            console.error("Ошибка автосдвига аттачментов:", err);
        } finally {
            isProcessingStacking = false;
            if (pendingStackItems) {
                const nextItems = pendingStackItems;
                pendingStackItems = null;
                handleAttachmentStacking(nextItems);
            }
        }
    }

    OBR.scene.items.onChange((items) => {
        handleAttachmentStacking(items);
    });

    // ===================================================================
    // 7. АТТАЧМЕНТ ЭЛЕКТРИЗАЦИИ (electrified_effect_icon_high)
    //    За каждую пройденную клетку отнимает 1d4 (1–4) ХП у родителя
    // ===================================================================
    let isProcessingElectrified = false;
    let pendingElectrifiedItems = null;

    async function handleElectrifiedMovement(items) {
        if (!items) return;
        if (isProcessingElectrified) {
            pendingElectrifiedItems = items;
            return;
        }

        const role = await OBR.player.getRole();
        if (role !== "GM") return;

        isProcessingElectrified = true;
        try {
            const itemsById = new Map(items.map((item) => [item.id, item]));
            const currentlyElectrifiedIds = new Set();

            for (const item of items) {
                if (item.type !== "IMAGE" || !item.name || !item.attachedTo) continue;
                if (item.name.toLowerCase().includes("electrified_effect_icon_high")) {
                    currentlyElectrifiedIds.add(item.attachedTo);
                }
            }

            // Убираем из трекера токены, с которых сняли электризацию или удалили их
            for (const trackedTargetId of Array.from(electrifiedTargets.keys())) {
                if (!currentlyElectrifiedIds.has(trackedTargetId) || !itemsById.has(trackedTargetId)) {
                    electrifiedTargets.delete(trackedTargetId);
                }
            }

            if (currentlyElectrifiedIds.size === 0) return;

            const dpi = await OBR.scene.grid.getDpi();
            const damageByTarget = new Map(); // targetId -> { totalDamage, cellsMoved, rolls, name }

            for (const targetId of currentlyElectrifiedIds) {
                const target = itemsById.get(targetId);
                if (!target) continue;

                const prev = electrifiedTargets.get(targetId);

                // Эффект только что привязали — фиксируем стартовую точку без урона
                if (!prev) {
                    electrifiedTargets.set(targetId, {
                        x: target.position.x,
                        y: target.position.y,
                        remainder: 0
                    });
                    continue;
                }

                const dx = Math.abs(target.position.x - prev.x);
                const dy = Math.abs(target.position.y - prev.y);

                if (dx === 0 && dy === 0) continue;

                // Расстояние в клетках по правилам сетки D&D (прямая и диагональ = 1 клетка)
                const cellsDelta = Math.max(dx, dy) / dpi;
                const totalCells = prev.remainder + cellsDelta;
                const fullCells = Math.floor(totalCells + 0.05);
                const newRemainder = Math.max(0, totalCells - fullCells);

                // Обновляем запомненные координаты до await, чтобы наш же updateItems не сработал повторно
                electrifiedTargets.set(targetId, {
                    x: target.position.x,
                    y: target.position.y,
                    remainder: newRemainder
                });

                if (fullCells <= 0) continue;

                const meta = target.metadata?.[BUBBLES_METADATA_ID];
                if (!meta || meta.health === undefined || Number.isNaN(Number(meta.health))) {
                    continue;
                }

                // Бросаем 1d4 за каждую пройденную клетку
                const rolls = [];
                let totalDamage = 0;
                for (let i = 0; i < fullCells; i++) {
                    const roll = Math.floor(Math.random() * 4) + 1;
                    rolls.push(roll);
                    totalDamage += roll;
                }

                damageByTarget.set(targetId, {
                    totalDamage,
                    cellsMoved: fullCells,
                    rolls,
                    name: target.name || "Без имени"
                });
            }

            if (damageByTarget.size > 0) {
                await OBR.scene.items.updateItems(Array.from(damageByTarget.keys()), (tokensToUpdate) => {
                    for (const t of tokensToUpdate) {
                        const info = damageByTarget.get(t.id);
                        if (!info || !t.metadata?.[BUBBLES_METADATA_ID]) continue;

                        const currentHp = Number(t.metadata[BUBBLES_METADATA_ID].health);
                        if (!Number.isNaN(currentHp)) {
                            t.metadata[BUBBLES_METADATA_ID].health = Math.max(0, currentHp - info.totalDamage);
                        }
                    }
                });

                for (const info of damageByTarget.values()) {
                    console.log(
                        `Электризация: ${info.name} прошёл ${info.cellsMoved} кл. Броски 1d4: [${info.rolls.join(", ")}] = ${info.totalDamage} урона!`
                    );
                }
            }
        } catch (err) {
            console.error("Ошибка обработки electrified_effect_icon_high:", err);
        } finally {
            isProcessingElectrified = false;
            if (pendingElectrifiedItems) {
                const nextItems = pendingElectrifiedItems;
                pendingElectrifiedItems = null;
                handleElectrifiedMovement(nextItems);
            }
        }
    }

    OBR.scene.items.onChange((items) => {
        handleElectrifiedMovement(items);
    });
});