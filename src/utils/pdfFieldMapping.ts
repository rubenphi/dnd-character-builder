import type { CharacterData, AbilityScores } from '@/stores/character'
import { modifier, proficiencyBonus, formatModifier, spellSaveDC, spellAttackBonus, feetToMeters, computeArmorClass } from './calculations'
import { apocalisseRules } from '@/data/apocalisse/rules'
import { getBrancaloniaFeatById } from '@/data/brancalonia/feats'
import { getDnd2024Feat } from '@/data/dnd2024/feats'
import { getMoveSlots, getKnownMoveCount, getBrawlClassFeature, getBrawlAce } from '@/data/brancalonia/brawl'
import { getSpells, getClasses, getSpellSlots, getMulticlassSpellSlots } from '@/data'
import { mezzaCompetenza } from '@/domain/competenze'
import {
  classNamesIt, brancaloniaClassNamesIt, apocalisseClassNamesIt,
  equipmentNamesIt, weaponNamesIt, armorNamesIt, equipmentPacksIt,
  translateGameTerm,
} from '@/i18n/gameTerms'

/**
 * Lingua con cui riempire la scheda. Brancalonia e Apocalisse hanno moduli
 * italiani e restano sempre in italiano; D&D 5e e 2024 seguono l'interfaccia.
 */
function sheetLocale(variant: string, uiLocale: string): string {
  if (variant === 'brancalonia' || variant === 'apocalisse') return 'it'
  return uiLocale === 'it' ? 'it' : 'en'
}

/** Capitalize a class ID for English display (e.g., "barbarian" → "Barbarian") */
function capitalizeId(id: string): string {
  return id.charAt(0).toUpperCase() + id.slice(1)
}

/** 'powder-dabbler' → 'Powder Dabbler' */
function titleCase(id: string): string {
  return id.split(/[-\s]/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
}

/**
 * Sigla della caratteristica sulle schede italiane: `.toUpperCase()` sulla
 * chiave inglese stampava 'CHA' e 'WIS' su Brancalonia e Apocalisse.
 */
const SIGLE_CARATTERISTICHE_IT: Record<string, string> = {
  str: 'FOR', dex: 'DES', con: 'COS', int: 'INT', wis: 'SAG', cha: 'CAR',
}
const siglaCaratteristica = (a: string) =>
  SIGLE_CARATTERISTICHE_IT[a.toLowerCase()] ?? a.toUpperCase()

/**
 * Nome della classe nella lingua della scheda. Il locale arriva già calcolato
 * da sheetLocale(): senza, D&D 5e e 2024 stampavano 'Druid 6' accanto a un
 * background e a un allineamento già tradotti.
 */
function pdfClassName(classId: string, variant: string, locale = 'it'): string {
  if (variant === 'brancalonia') {
    return brancaloniaClassNamesIt[classId] ?? classNamesIt[capitalizeId(classId)] ?? capitalizeId(classId)
  }
  if (variant === 'apocalisse') {
    return apocalisseClassNamesIt[classId] ?? classNamesIt[capitalizeId(classId)] ?? capitalizeId(classId)
  }
  if (locale !== 'it') return capitalizeId(classId)
  return classNamesIt[capitalizeId(classId)] ?? capitalizeId(classId)
}


/**
 * Nome di un pezzo d'equipaggiamento nella lingua della scheda. I dati usano
 * tanto nomi propri ('Chain Mail') quanto slug ('dungeoneer-pack'), quindi si
 * provano nell'ordine le tabelle esistenti.
 */
function pdfEquipmentName(item: string, locale: string): string {
  if (locale !== 'it') return item
  const titled = titleCase(item)
  const packKey = /-pack$/.test(item)
    ? `${titleCase(item.replace(/-pack$/, ''))}'s Pack`
    : ''
  return equipmentNamesIt[item]
    ?? equipmentNamesIt[titled]
    ?? weaponNamesIt[titled]
    ?? armorNamesIt[titled]
    ?? (packKey ? equipmentPacksIt[packKey] ?? item : item)
}

/**
 * Nome di un incantesimo a partire dal suo id ('1-jump', 'blade-ward').
 * Senza questa risoluzione la scheda stampava l'id grezzo.
 */
/**
 * Un incantesimo può essere memorizzato per id ('3-fireball', 'shillelagh')
 * oppure per nome ('Fireball'): il generatore casuale usa gli id, i
 * personaggi scritti a mano usano i nomi. Cercare solo per id lasciava i
 * secondi irrisolti, e da lì uscivano in inglese e al livello sbagliato.
 */
function findSpell(ref: string, char: CharacterData) {
  const all = getSpells(char.variant)
  return all.find(sp => sp.id === ref)
    ?? all.find(sp => sp.name.toLowerCase() === ref.toLowerCase())
}

function pdfSpellName(spellId: string, char: CharacterData, locale: string): string {
  const found = findSpell(spellId, char)
  const english = found?.name ?? titleCase(spellId.replace(/^\d+-/, ''))
  return translateGameTerm(english, locale, 'spell')
}
/**
 * Livello di un incantesimo noto. L'id di norma lo porta nel prefisso
 * ('1-jump'), ma i 13 incantesimi esclusivi di Brancalonia ne sono privi
 * ('chex', 'cleanse', 'illusory-tribute'): il livello va letto dai dati, e il
 * prefisso resta solo come ripiego per un id che i dati non conoscono.
 */
function pdfSpellLevel(spellId: string, char: CharacterData): number {
  const found = findSpell(spellId, char)
  if (found) return found.level
  const prefixed = /^(\d+)-/.exec(spellId)
  return prefixed ? Number(prefixed[1]) : 0
}

/**
 * Incantesimi noti raggruppati per livello, in ordine di lista. Il livello
 * arriva dai dati, non dal prefisso dell'id.
 */
function spellsByLevel(char: CharacterData): Map<number, string[]> {
  const byLevel = new Map<number, string[]>()
  // Chi prepara gli incantesimi (chierico, druido, mago, paladino) li tiene in
  // `spellsPrepared`: leggendo solo `spellsKnown` la sua scheda usciva senza
  // un solo incantesimo.
  const noti = [...new Set([...char.spellsKnown, ...char.spellsPrepared])]
  for (const id of noti) {
    const lv = pdfSpellLevel(id, char)
    const bucket = byLevel.get(lv)
    if (bucket) bucket.push(id)
    else byLevel.set(lv, [id])
  }
  return byLevel
}

/**
 * Slot incantesimo per livello, multiclasse compreso. La scheda si esporta a
 * riposo compiuto, quindi 'SlotsRemaining' vale quanto 'SlotsTotal'.
 */
function pdfSpellSlots(char: CharacterData): Record<number, number> {
  const classes = char.classes ?? []
  if (classes.length >= 2) {
    const entries = classes.map(entry => {
      const cls = getClasses(char.variant).find(c => c.id === entry.classId)
      // Un guerriero o un ladro senza sottoclasse da incantatore non porta
      // nulla al livello da incantatore, come già fa il passo 7
      const casterType = cls?.spellcasting?.casterType === 'third' && !entry.subclass
        ? null
        : cls?.spellcasting?.casterType ?? null
      return { classId: entry.classId, level: entry.level, casterType }
    })
    const { slots, pactSlots } = getMulticlassSpellSlots(entries, char.variant)
    const merged: Record<number, number> = { ...slots }
    for (const [lv, n] of Object.entries(pactSlots)) {
      merged[Number(lv)] = (merged[Number(lv)] ?? 0) + n
    }
    return merged
  }
  if (!char.spellcastingClass) return {}
  // La variante serviva anche qui: senza, la scheda esportata di un paladino
  // 2024 di 1º livello usciva senza slot, e un guerriero 2024 ne riceveva da
  // terzo incantatore, che nel 2024 non e'.
  return getSpellSlots(char.spellcastingClass, char.level, char.variant)
}

function totalAbility(char: CharacterData, ability: keyof AbilityScores): number {
  return char.abilityScores[ability] + (char.racialBonuses[ability] || 0)
}

function abilityMod(char: CharacterData, ability: keyof AbilityScores): number {
  return modifier(totalAbility(char, ability))
}

function skillBonus(char: CharacterData, skillId: string, ability: keyof AbilityScores): number {
  const mod = abilityMod(char, ability)
  // Metà competenza dove la competenza piena non c'è: è il Factotum del bardo.
  const prof = char.skillProficiencies.includes(skillId)
    ? proficiencyBonus(char.level)
    : mezzaCompetenza(char)
  const expert = char.skillExpertise.includes(skillId) ? proficiencyBonus(char.level) : 0
  return mod + prof + expert
}

function savingThrow(char: CharacterData, ability: keyof AbilityScores): number {
  const mod = abilityMod(char, ability)
  const prof = char.savingThrowProficiencies.includes(ability) ? proficiencyBonus(char.level) : 0
  return mod + prof
}

export function getDnd5eFieldMapping(char: CharacterData, uiLocale = 'en'): Record<string, string | boolean> {
  const prof = proficiencyBonus(char.level)
  const loc = sheetLocale(char.variant, uiLocale)
  const fields: Record<string, string | boolean> = {}

  // Basic Info
  fields['CharacterName'] = char.name
  const classes = char.classes ?? []
  if (classes.length >= 2) {
    fields['ClassLevel'] = classes
      .map(c => `${pdfClassName(c.classId, char.variant, loc)} ${c.level}`)
      .join(' / ')
  } else {
    fields['ClassLevel'] = `${pdfClassName(char.className, char.variant, loc)} ${char.level}`
  }
  fields['Level'] = String(char.level)
  fields['Background'] = translateGameTerm(char.background, loc, 'background')
  const raceDisplay = translateGameTerm(char.race, loc, 'race')
  const subraceDisplay = char.subrace ? translateGameTerm(char.subrace, loc, 'subrace') : ''
  fields['Race'] = subraceDisplay ? `${raceDisplay} (${subraceDisplay})` : raceDisplay
  if (char.subclass) {
    fields['Subclass'] = translateGameTerm(char.subclass, loc, 'subclass')
  }
  fields['Alignment'] = translateGameTerm(char.alignment, loc, 'alignment')
  fields['XP'] = String(char.experiencePoints)

  // Ability Scores
  const abilities: (keyof AbilityScores)[] = ['str', 'dex', 'con', 'int', 'wis', 'cha']
  const abilityFieldMap: Record<string, string> = {
    str: 'STR', dex: 'DEX', con: 'CON', int: 'INT', wis: 'WIS', cha: 'CHA',
  }
  const modFieldMap: Record<string, string> = {
    str: 'STRmod', dex: 'DEXmod', con: 'CONmod', int: 'INTmod', wis: 'WISmod', cha: 'CHAmod',
  }
  const profFieldMap: Record<string, string> = {
    str: 'Check Box ST Str', dex: 'Check Box ST Dex', con: 'Check Box ST Con',
    int: 'Check Box ST Int', wis: 'Check Box ST Wis', cha: 'Check Box ST Cha',
  }
  const stFieldMap: Record<string, string> = {
    str: 'ST Strength', dex: 'ST Dexterity', con: 'ST Constitution',
    int: 'ST Intelligence', wis: 'ST Wisdom', cha: 'ST Charisma',
  }

  for (const a of abilities) {
    const abilityField = abilityFieldMap[a]!
    const modField = modFieldMap[a]!
    const stField = stFieldMap[a]!
    const profField = profFieldMap[a]!
    fields[abilityField] = String(totalAbility(char, a))
    fields[modField] = String(abilityMod(char, a))
    fields[stField] = String(savingThrow(char, a))
    if (char.savingThrowProficiencies.includes(a)) {
      fields[profField] = true
    }
  }

  // Combat Stats
  fields['AC'] = String(computeArmorClass(char))
  fields['Initiative'] = String(abilityMod(char, 'dex'))
  fields['Speed'] = `${feetToMeters(char.speed)}m`
  fields['HPMax'] = String(char.maxHp)
  fields['HPCurrent'] = String(char.currentHp || char.maxHp)
  fields['HPTemp'] = String(char.tempHp || '')
  // 'HDTotal' e 'HD' sono la riga «Total» e il riquadro grande della stessa
  // casella DADI VITA: devono dire la stessa cosa. Sul multiclasse il dado è
  // uno per classe, quindi anche 'HD' elenca le classi invece di moltiplicare
  // il livello totale per il dado della sola classe principale.
  const hdClasses = char.classes ?? []
  const hitDice = hdClasses.length >= 2
    ? hdClasses.map(c => `${c.level}d${c.hitDie}`).join(' + ')
    : `${char.level}d${char.hitDie}`
  fields['HDTotal'] = hitDice
  fields['HD'] = hitDice
  fields['ProfBonus'] = String(prof)
  fields['Passive'] = String(10 + skillBonus(char, 'perception', 'wis'))

  // Skills
  const skillFieldMap: Record<string, { field: string; profField: string; ability: keyof AbilityScores }> = {
    acrobatics: { field: 'Acrobatics', profField: 'Check Box Acrobatics', ability: 'dex' },
    'animal-handling': { field: 'Animal', profField: 'Check Box Animal', ability: 'wis' },
    arcana: { field: 'Arcana', profField: 'Check Box Arcana', ability: 'int' },
    athletics: { field: 'Athletics', profField: 'Check Box Athletics', ability: 'str' },
    deception: { field: 'Deception', profField: 'Check Box Deception', ability: 'cha' },
    history: { field: 'History', profField: 'Check Box History', ability: 'int' },
    insight: { field: 'Insight', profField: 'Check Box Insight', ability: 'wis' },
    intimidation: { field: 'Intimidation', profField: 'Check Box Intimidation', ability: 'cha' },
    investigation: { field: 'Investigation', profField: 'Check Box Investigation', ability: 'int' },
    medicine: { field: 'Medicine', profField: 'Check Box Medicine', ability: 'wis' },
    nature: { field: 'Nature', profField: 'Check Box Nature', ability: 'int' },
    perception: { field: 'Perception', profField: 'Check Box Perception', ability: 'wis' },
    performance: { field: 'Performance', profField: 'Check Box Performance', ability: 'cha' },
    persuasion: { field: 'Persuasion', profField: 'Check Box Persuasion', ability: 'cha' },
    religion: { field: 'Religion', profField: 'Check Box Religion', ability: 'int' },
    'sleight-of-hand': { field: 'SleightofHand', profField: 'Check Box SleightofHand', ability: 'dex' },
    stealth: { field: 'Stealth', profField: 'Check Box Stealth', ability: 'dex' },
    survival: { field: 'Survival', profField: 'Check Box Survival', ability: 'wis' },
  }

  for (const [skillId, mapping] of Object.entries(skillFieldMap)) {
    fields[mapping.field] = String(skillBonus(char, skillId, mapping.ability))
    if (char.skillProficiencies.includes(skillId)) {
      fields[mapping.profField] = true
    }
  }

  // Weapons (up to 6)
  for (let i = 0; i < Math.min(char.weapons.length, 6); i++) {
    const wpn = char.weapons[i]!
    const n = i + 1
    fields[`Wpn${n} Name`] = `${translateGameTerm(wpn.name, loc, 'weapon')}${wpn.magicBonus ? ` +${wpn.magicBonus}` : ''}`
    // attackBonus is already the final number, proficiency and ability included
    fields[`Wpn${n} AtkBonus`] = formatModifier(wpn.attackBonus)
    fields[`Wpn${n} Damage`] = wpn.damage
  }

  // Equipment & Other
  const armorLine = char.armor ? [translateGameTerm(char.armor, loc, 'armor')] : []
  fields['Equipment'] = [...armorLine, ...char.equipment.map(e => pdfEquipmentName(e, loc))].join(', ')
  const profLine = char.proficienciesOther.map(pr => translateGameTerm(pr, loc, 'proficiency')).join(', ')
  fields['ProficienciesLang'] = profLine
  fields['Languages'] = char.languages.map(l => translateGameTerm(l, loc, 'language')).join(', ')
  // Features and Traits - include Apocalisse mark/virtue/sin/humanity if applicable
  const featureLines = char.featuresTraits.map(f => translateGameTerm(f, loc, 'feature'))
  if (char.variant === 'dnd2024') {
    const bg = char.background
    const feat = char.feat ? getDnd2024Feat(char.feat) : undefined
    // Il nome del talento va tradotto come tutto il resto della scheda:
    // qui usciva in inglese in mezzo a una riga italiana.
    if (feat) featureLines.push(`Talento: ${translateGameTerm(feat.name, loc, 'feature')}`)
    // Il background va tradotto come nel campo dedicato: qui finiva l'id
    // grezzo, e la scheda leggeva 'Background: acolyte'.
    if (bg) featureLines.push(`Background: ${translateGameTerm(bg, loc, 'background')}`)
  }
  if (char.variant === 'brancalonia') {
    if (char.feat) {
      const featObj = getBrancaloniaFeatById(char.feat)
      if (featObj) featureLines.push(`Talento: ${featObj.nameOriginal}`)
    }
    if (char.className) {
      featureLines.push(`Rissa - Slot mossa: ${getMoveSlots(char.level)}, Mosse: ${getKnownMoveCount(char.level)}`)
      const brawlFeat = getBrawlClassFeature(char.className)
      if (brawlFeat) featureLines.push(`Mossa di Classe: ${brawlFeat.nameOriginal}`)
      const ace = char.level >= 6 ? getBrawlAce(char.className) : undefined
      if (ace) featureLines.push(`Asso nella Manica: ${ace.nameOriginal}`)
    }
  }
  if (char.variant === 'apocalisse') {
    if (char.mark) {
      const markObj = apocalisseRules.marks.find(m => m.id === char.mark)
      if (markObj) {
        featureLines.push(`Marchio: ${markObj.nameOriginal}`)
        if (char.markSpirit) {
          const spirit = markObj.spirits.find(s => s.id === char.markSpirit)
          if (spirit) featureLines.push(`Spirito: ${spirit.nameOriginal}`)
        }
      }
    }
    if (char.virtue) {
      const virtueObj = apocalisseRules.virtues.find(v => v.id === char.virtue)
      if (virtueObj) featureLines.push(`Virtù: ${virtueObj.nameOriginal}`)
    }
    if (char.sin) {
      const sinObj = apocalisseRules.sins.find(s => s.id === char.sin)
      if (sinObj) featureLines.push(`Peccato: ${sinObj.nameOriginal}`)
    }
    featureLines.push(`Umanità: ${char.humanity}`)
  }
  fields['Features and Traits'] = featureLines.join('\n')
  if (char.variant === 'dnd2024' && char.feat) {
    const feat = getDnd2024Feat(char.feat)
    if (feat) fields['Feats'] = translateGameTerm(feat.name, loc, 'feature')
  }

  // Coins
  fields['CP'] = String(char.coins.cp || '')
  fields['SP'] = String(char.coins.sp || '')
  fields['EP'] = String(char.coins.ep || '')
  fields['GP'] = String(char.coins.gp || '')
  fields['PP'] = String(char.coins.pp || '')

  // Page 2 - Appearance, Backstory
  const historyParts = [
    char.backstory,
    char.personalityTraits ? `Rasgos: ${char.personalityTraits}` : '',
    char.ideals ? `Ideales: ${char.ideals}` : '',
    char.bonds ? `Vínculos: ${char.bonds}` : '',
    char.flaws ? `Defectos: ${char.flaws}` : '',
  ].filter(Boolean)
  fields['Backstory'] = historyParts.join('\n\n')
  // Character Appearance: compose a physical description from detail fields
  const appearanceParts = [
    char.age ? `Edad: ${char.age}` : '',
    char.height ? `Altura: ${char.height}` : '',
    char.weight ? `Peso: ${char.weight}` : '',
    char.eyes ? `Ojos: ${char.eyes}` : '',
    char.hair ? `Pelo: ${char.hair}` : '',
    char.skin ? `Piel: ${char.skin}` : '',
  ].filter(Boolean)
  fields['Appearance'] = appearanceParts.join('\n')

  // Page 2 - Spellcasting
  if (char.spellcastingAbility) {
    fields['SpellcastingAbility'] = char.spellcastingAbility.toUpperCase()
    const sMod = abilityMod(char, char.spellcastingAbility as keyof AbilityScores)
    fields['SpellMod'] = formatModifier(sMod)
    fields['SpellSaveDC'] = String(spellSaveDC(prof, sMod))
    fields['SpellAtkBonus'] = formatModifier(spellAttackBonus(prof, sMod))

    const byLevel = spellsByLevel(char)
    const slots = pdfSpellSlots(char)
    let spellRow = 1
    for (let lv = 0; lv <= 9; lv++) {
      const ids = lv === 0
        ? [...char.cantrips, ...(byLevel.get(0) ?? []).filter(id => !char.cantrips.includes(id))]
        : byLevel.get(lv) ?? []
      for (const sp of ids) {
        if (spellRow > 30) break
        fields[`SpellLevel ${spellRow}`] = lv === 0 ? 'Truco' : String(lv)
        fields[`SpellName ${spellRow}`] = pdfSpellName(sp, char, loc)
        spellRow++
      }
      if (lv >= 1) {
        const n = slots[lv] ?? 0
        fields[`SlotsTotal ${lv}`] = n > 0 ? String(n) : ''
      }
    }
  }

  return fields
}

export function getBrancaloniaFieldMapping(char: CharacterData): Record<string, string | boolean> {
  const prof = proficiencyBonus(char.level)
  const fields: Record<string, string | boolean> = {}

  // Basic Info
  fields['Nome'] = char.name
  fields['Classe'] = pdfClassName(char.className, 'brancalonia')
  fields['Liv'] = String(char.level)
  fields['Background'] = translateGameTerm(char.background, 'it', 'background')
  // La casella della razza si chiama 'Nome 1' nel modello: un nome sbagliato
  // rimasto nel PDF originale. È quella a destra di Background, sotto
  // l'etichetta stampata "Razza" (oggetto 307R per chi la ispeziona con pdf.js).
  const razza = translateGameTerm(char.race, 'it', 'race')
  const sottorazza = char.subrace ? translateGameTerm(char.subrace, 'it', 'subrace') : ''
  fields['Nome 1'] = sottorazza ? `${razza} (${sottorazza})` : razza
  fields['Nome Giocatore'] = char.playerName
  fields['Allineamento'] = translateGameTerm(char.alignment, 'it', 'alignment')
  fields['Taglia'] = translateGameTerm(char.size || 'Medium', 'it', 'size')
  fields['Bonus Competenza'] = String(prof)
  fields['Ispirazione'] = ''

  // Ability Scores
  fields['Forza'] = String(totalAbility(char, 'str'))
  fields['Mod For'] = String(abilityMod(char, 'str'))
  fields['Des'] = String(totalAbility(char, 'dex'))
  fields['Mod Des'] = String(abilityMod(char, 'dex'))
  fields['Cos'] = String(totalAbility(char, 'con'))
  fields['MOD Cos'] = String(abilityMod(char, 'con'))
  fields['Int'] = String(totalAbility(char, 'int'))
  fields['Mod Int'] = String(abilityMod(char, 'int'))
  fields['Sag'] = String(totalAbility(char, 'wis'))
  fields['Mod Sag'] = String(abilityMod(char, 'wis'))
  fields['Car'] = String(totalAbility(char, 'cha'))
  fields['Mod Car'] = String(abilityMod(char, 'cha'))

  // Saving Throws
  fields['TSforza'] = String(savingThrow(char, 'str'))
  fields['TSdestreza'] = String(savingThrow(char, 'dex'))
  fields['TScostituzione'] = String(savingThrow(char, 'con'))
  fields['TSinteligenza'] = String(savingThrow(char, 'int'))
  fields['TSsaggezza'] = String(savingThrow(char, 'wis'))
  fields['TScarisma'] = String(savingThrow(char, 'cha'))

  // Combat
  fields['CA '] = String(computeArmorClass(char))
  fields['Iniziativa'] = String(abilityMod(char, 'dex'))
  fields['Max PF'] = String(char.maxHp)
  fields['PF attuali '] = String(char.currentHp || char.maxHp)
  fields['PF Temporanei '] = String(char.tempHp || '')
  fields['Dadi Vita'] = `${char.level}d${char.hitDie}`
  fields['Percezione Passiva'] = String(10 + skillBonus(char, 'perception', 'wis'))

  // Skills
  const brancSkillMap: Record<string, { field: string; ability: keyof AbilityScores }> = {
    acrobatics: { field: 'Acrobazia', ability: 'dex' },
    'animal-handling': { field: 'Addestrare Animali', ability: 'wis' },
    arcana: { field: 'Arcano', ability: 'int' },
    athletics: { field: 'Atletica', ability: 'str' },
    stealth: { field: 'Furtività', ability: 'dex' },
    investigation: { field: 'Indagare', ability: 'int' },
    deception: { field: 'Inganno', ability: 'cha' },
    intimidation: { field: 'Intimidire', ability: 'cha' },
    performance: { field: 'Intrattenere', ability: 'cha' },
    insight: { field: 'Intuizione', ability: 'wis' },
    medicine: { field: 'Medicina', ability: 'wis' },
    nature: { field: 'Natura', ability: 'int' },
    perception: { field: 'Percezione', ability: 'wis' },
    persuasion: { field: 'Persuasione', ability: 'cha' },
    'sleight-of-hand': { field: 'Rapidità di Mano', ability: 'dex' },
    religion: { field: 'Religione', ability: 'int' },
    survival: { field: 'Sopravvivenza', ability: 'wis' },
    history: { field: 'Storia', ability: 'int' },
  }

  for (const [skillId, mapping] of Object.entries(brancSkillMap)) {
    fields[mapping.field] = String(skillBonus(char, skillId, mapping.ability))
  }

  // Weapons (up to 3)
  for (let i = 0; i < Math.min(char.weapons.length, 3); i++) {
    const wpn = char.weapons[i]!
    fields[`Arma ${i + 1}`] = `${translateGameTerm(wpn.name, 'it', 'weapon')}${wpn.magicBonus ? ` +${wpn.magicBonus}` : ''}`
    fields[`Bonus ${i + 1}`] = formatModifier(wpn.attackBonus)
    fields[`Danno ${i + 1}`] = wpn.damage
  }

  // Equipment
  const brancArmor = char.armor ? [translateGameTerm(char.armor, 'it', 'armor')] : []
  fields['Equipaggiamento'] = [...brancArmor, ...char.equipment.map(e => pdfEquipmentName(e, 'it'))].join(', ')
  fields['Tratti Caratteriali'] = char.personalityTraits
  fields['Ideali'] = char.ideals
  fields['Legami'] = char.bonds
  fields['Difetti'] = char.flaws
  fields['Privilegi'] = char.featuresTraits.map(f => translateGameTerm(f, 'it', 'feature')).join('\n')
  fields['Alleati'] = char.allies
  const noteContent = [char.backstory, char.sessionNotes].filter(Boolean).join('\n\n')
  fields['Note'] = noteContent
  fields['Malefatte'] = char.misdeeds || ''

  // Coins (silver standard)
  // Le quattro caselle del borsello, da sinistra: MR, MA, MF, MO. Il manuale
  // (Ambientazione, "Il denaro") le scioglie così: spicci di rame, denaro
  // d'argento, soldo di ferro -- "l'electrum non esiste, e al suo posto
  // abbiamo il soldo di ferro" -- e oro. Argento e ferro erano scambiati.
  fields['MR'] = String(char.coins.cp || '')
  fields['MA'] = String(char.coins.sp || '')
  fields['MF '] = String(char.coins.ep || '')
  fields['MO'] = String(char.coins.gp || '')

  // Spellcasting
  if (char.spellcastingAbility) {
    fields['Classe Incantatore '] = pdfClassName(char.spellcastingClass, 'brancalonia')
    fields['Caratteristica da incantatore'] = siglaCaratteristica(char.spellcastingAbility)
    const sMod = abilityMod(char, char.spellcastingAbility as keyof AbilityScores)
    fields['CD TS incantesimi'] = String(spellSaveDC(prof, sMod))
    fields['Bonus al copire incanteismi'] = formatModifier(spellAttackBonus(prof, sMod))
    // Il livello arriva dai dati: gli incantesimi esclusivi di Brancalonia non
    // hanno il prefisso numerico nell'id e altrimenti sparirebbero dalla scheda
    const byLevel = spellsByLevel(char)
    const spellList = (lv: number) => (byLevel.get(lv) ?? [])
      .map(sp => pdfSpellName(sp, char, 'it'))
      .join(', ')
    fields['Trucchetti'] = [...char.cantrips, ...(byLevel.get(0) ?? []).filter(id => !char.cantrips.includes(id))]
      .map(sp => pdfSpellName(sp, char, 'it'))
      .join(', ')
    fields['Incantesimi livello 1 '] = spellList(1)
    fields['Incantesimi livello 2'] = spellList(2)
    fields['Incantesimi livello 3'] = spellList(3)
  }

  // Brawling
  fields['Mosse'] = char.brawlingMoves.map(m => translateGameTerm(m, 'it', 'trait')).join(', ')

  return fields
}

/**
 * Scheda di Apocalisse. Fino a ieri i personaggi di questa variante uscivano
 * sulla scheda di D&D, perché il PDF dell'ambientazione non era un modulo
 * compilabile: Marchio, Spirito, Virtù, Peccato e Umanità finivano schiacciati
 * dentro la casella dei privilegi. Ora il modello ha i suoi campi e ognuna di
 * quelle voci ha il proprio posto, come sul manuale.
 *
 * I nomi dei campi sono quelli che abbiamo dato noi al modulo, in italiano,
 * perché la scheda esiste solo in italiano.
 */
export function getApocalisseFieldMapping(char: CharacterData): Record<string, string | boolean> {
  const prof = proficiencyBonus(char.level)
  const f: Record<string, string | boolean> = {}
  const it = (id: string, kind: Parameters<typeof translateGameTerm>[2]) =>
    translateGameTerm(id, 'it', kind)

  // ── Anagrafica ──
  f['nome-personaggio'] = char.name
  f['nome-giocatore'] = char.playerName
  f['origine'] = it(char.race, 'race') + (char.subrace ? ` (${it(char.subrace, 'subrace')})` : '')
  // La riga CLASSE E LIVELLO è lunga 100 pt: l'archetipo di Apocalisse
  // ("Stregone di Discendenza Ultraterrena") non ci entra a nessun corpo
  // leggibile. Sulla riga va la classe base col livello, e l'archetipo — che
  // altrimenti sparirebbe dalla scheda — prende la riga FAZIONE, larga 156 pt,
  // che l'app lasciava vuota.
  f['classe-livello'] = `${pdfClassName(char.className, 'dnd5e')} ${char.level}`
  f['fazione'] = pdfClassName(char.className, 'apocalisse')
  f['punti-esperienza'] = String(char.experiencePoints || '')

  // ── Caratteristiche ──
  const CAR: (keyof AbilityScores)[] = ['str', 'dex', 'con', 'int', 'wis', 'cha']
  for (const a of CAR) {
    f[`car-${a}`] = String(totalAbility(char, a))
    f[`mod-${a}`] = formatModifier(abilityMod(char, a))
    f[`ts-${a}`] = formatModifier(savingThrow(char, a))
  }
  f['bonus-competenza'] = formatModifier(prof)
  f['ispirazione'] = ''

  // ── Abilità, nell'ordine in cui la scheda le stampa ──
  const ABILITA: [string, keyof AbilityScores][] = [
    ['acrobatics', 'dex'], ['animal-handling', 'wis'], ['arcana', 'int'], ['athletics', 'str'],
    ['stealth', 'dex'], ['investigation', 'int'], ['deception', 'cha'], ['intimidation', 'cha'],
    ['performance', 'cha'], ['insight', 'wis'], ['medicine', 'wis'], ['nature', 'int'],
    ['perception', 'wis'], ['persuasion', 'cha'], ['sleight-of-hand', 'dex'], ['religion', 'int'],
    ['survival', 'wis'], ['history', 'int'],
  ]
  for (const [id, ab] of ABILITA) f[`ab-${id}`] = formatModifier(skillBonus(char, id, ab))
  f['percezione-passiva'] = String(10 + skillBonus(char, 'perception', 'wis'))

  // ── Combattimento ──
  f['classe-armatura'] = String(computeArmorClass(char))
  f['iniziativa'] = formatModifier(abilityMod(char, 'dex') + mezzaCompetenza(char))
  f['velocita'] = `${feetToMeters(char.speed)}m`
  f['pf-attuali'] = String(char.currentHp || char.maxHp)
  f['pf-temporanei'] = String(char.tempHp || '')
  f['dadi-vita'] = `${char.level}d${char.hitDie}`
  f['dadi-vita-totale'] = String(char.level)

  // ── Marchio, Virtù e Peccato: il cuore dell'ambientazione ──
  const marchio = char.mark ? apocalisseRules.marks.find(m => m.id === char.mark) : undefined
  const spirito = marchio && char.markSpirit
    ? marchio.spirits.find(s => s.id === char.markSpirit)
    : undefined
  // La barra sotto l'etichetta MARCHIO è larga 68 pt: "Marchio della Bestia —
  // Spirito della Desolazione" ci sborda da entrambi i lati. L'etichetta
  // stampata dice già MARCHIO e SPIRITO, quindi qui restano i soli nomi.
  const senzaPrefisso = (s: string | undefined) =>
    (s ?? '').replace(/^(?:Marchio|Spirito)\s+(?:della|degli|dei|dell[’']|del|di)\s*/i, '')
  // Separatore stretto: col trattino lungo la coppia più lunga ("Signore —
  // Desolazione") supera comunque la barra.
  f['marchio'] = [senzaPrefisso(marchio?.nameOriginal), senzaPrefisso(spirito?.nameOriginal)]
    .filter(Boolean).join(' · ')
  f['virtu'] = apocalisseRules.virtues.find(v => v.id === char.virtue)?.nameOriginal ?? ''
  f['peccato'] = apocalisseRules.sins.find(s => s.id === char.sin)?.nameOriginal ?? ''
  const dado = apocalisseRules.markDiceProgression
    .find(d => char.level >= d.levelRange[0] && char.level <= d.levelRange[1])
  f['dadi-marchio'] = dado?.die ?? ''

  // ── Armi: la scheda ne stampa tre ──
  for (let i = 0; i < 3; i++) {
    const w = char.weapons[i]
    f[`arma${i + 1}-nome`] = w ? `${it(w.name, 'weapon')}${w.magicBonus ? ` +${w.magicBonus}` : ''}` : ''
    f[`arma${i + 1}-bonus`] = w ? formatModifier(w.attackBonus) : ''
    f[`arma${i + 1}-danni`] = w ? w.damage : ''
  }

  const armatura = char.armor ? [it(char.armor, 'armor')] : []
  f['equipaggiamento'] = [...armatura, ...char.equipment.map(e => pdfEquipmentName(e, 'it'))].join(', ')

  // ── Monete: cinque caselle, rame argento electro oro platino ──
  f['moneta-mr'] = String(char.coins.cp || '')
  f['moneta-ma'] = String(char.coins.sp || '')
  f['moneta-me'] = String(char.coins.ep || '')
  f['moneta-mo'] = String(char.coins.gp || '')
  f['moneta-mp'] = String(char.coins.pp || '')

  // ── Pagina 2 ──
  f['privilegi'] = char.featuresTraits.map(x => it(x, 'feature')).join('\n')
  f['occhi'] = char.eyes
  f['carnagione'] = char.skin
  f['capelli'] = char.hair
  f['eta'] = char.age
  f['altezza'] = char.height
  f['peso'] = char.weight
  // SEGNI PARTICOLARI è un riquadro da cinque righe: tratti, ideali, legami e
  // difetti insieme ne occupavano otto o dieci e sbordavano dal bordo. Qui
  // restano i soli tratti; il resto scende nel riquadro STORIA, che l'app
  // riempie di rado e che ha tredici righe.
  f['segni-particolari'] = char.personalityTraits
  f['storia'] = [
    char.backstory,
    char.ideals && `Ideali: ${char.ideals}`,
    char.bonds && `Legami: ${char.bonds}`,
    char.flaws && `Difetti: ${char.flaws}`,
  ].filter(Boolean).join('\n')
  const lingue = char.languages.map(l => it(l, 'language'))
  const competenze = char.proficienciesOther.map(p => it(p, 'proficiency'))
  f['competenze-linguaggi'] = [
    competenze.length ? `Competenze: ${competenze.join(', ')}` : '',
    lingue.length ? `Lingue: ${lingue.join(', ')}` : '',
    `Umanità: ${char.humanity}`,
  ].filter(Boolean).join('\n')
  f['tesoro'] = [char.treasure, char.allies && `Alleati: ${char.allies}`].filter(Boolean).join('\n')

  // ── Pagina 3: incantesimi ──
  if (char.spellcastingAbility) {
    // Come sopra: sulla riga ci sta la classe, non l'archetipo.
    f['classe-incantatore'] = pdfClassName(char.spellcastingClass, 'dnd5e')
    f['caratteristica-incantatore'] = siglaCaratteristica(char.spellcastingAbility)
    const mod = abilityMod(char, char.spellcastingAbility as keyof AbilityScores)
    f['cd-incantesimi'] = String(spellSaveDC(prof, mod))
    f['bonus-attacco-incantesimi'] = formatModifier(spellAttackBonus(prof, mod))

    const perLivello = spellsByLevel(char)
    const elenco = (lv: number) => (perLivello.get(lv) ?? [])
      .map(sp => pdfSpellName(sp, char, 'it'))
    // La pagina degli incantesimi ha una casella per ogni riga stampata, così
    // ogni nome cade sulla sua riga. Le righe disegnate sono nove per i livelli
    // 0-3, otto per i livelli 4-7, sei per l'8° e il 9°. Quando gli incantesimi
    // sono più delle righe l'ultima li raccoglie tutti separati da virgola:
    // stanno stretti, ma nessuno sparisce dalla scheda.
    const perRiga = (base: string, nomi: string[], righe: number) => {
      for (let i = 0; i < righe; i++) {
        f[`${base}-${i + 1}`] = i === righe - 1
          ? nomi.slice(i).join(', ')
          : (nomi[i] ?? '')
      }
    }
    perRiga('trucchetti', [
      ...char.cantrips,
      ...(perLivello.get(0) ?? []).filter(id => !char.cantrips.includes(id)),
    ].map(sp => pdfSpellName(sp, char, 'it')), 9)
    for (let lv = 1; lv <= 9; lv++) {
      perRiga(`incantesimi${lv}`, elenco(lv), lv <= 3 ? 9 : lv <= 7 ? 8 : 6)
    }

    const slot = pdfSpellSlots(char)
    for (let lv = 1; lv <= 9; lv++) {
      const n = slot[lv] ?? 0
      f[`slot${lv}-totali`] = n ? String(n) : ''
      // La scheda si esporta a riposo compiuto: nessuno slot è ancora speso.
      f[`slot${lv}-spesi`] = ''
    }
  }

  return f
}
