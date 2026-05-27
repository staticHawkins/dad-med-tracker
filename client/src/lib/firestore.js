import { collection, doc, setDoc, getDoc, deleteDoc, getDocs, updateDoc, arrayUnion, arrayRemove, writeBatch, deleteField } from 'firebase/firestore'
import { db } from '../firebase'
import { today, todayStr } from './medUtils'

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2)
}

function dl(name, content, type) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([content], { type }))
  a.download = name
  a.click()
  URL.revokeObjectURL(a.href)
}

function computeFrequency(fields) {
  const p = fields.frequencyPreset
  if (p === 'twice-daily')     return 2
  if (p === 'every-other-day') return 0.5
  if (p === 'as-needed')       return 0
  if (p === 'custom') {
    const count = parseFloat(fields.frequencyCustomCount) || 1
    const every = parseFloat(fields.frequencyCustomEvery) || 1
    const unit  = fields.frequencyCustomUnit === 'weeks' ? every * 7 : every
    return count / unit
  }
  return 1 // once-daily default
}

export async function saveMed(fields, editId) {
  const med = {
    id: editId || newId(),
    name: fields.name,
    brandName: fields.brandName || '',
    dose: fields.dose,
    frequency: computeFrequency(fields),
    frequencyPreset: fields.frequencyPreset || 'once-daily',
    frequencyCustomCount: fields.frequencyCustomCount || '1',
    frequencyCustomEvery: fields.frequencyCustomEvery || '1',
    frequencyCustomUnit:  fields.frequencyCustomUnit  || 'days',
    filledDate: fields.filledDate,
    supply: fields.supply,
    refillDate: fields.refillDate || '',
    pharmacy: fields.pharmacy,
    rxNum: fields.rxNum,
    doctor: fields.doctor,
    instructions: fields.instructions,
    purpose: fields.purpose || '',
    active: fields.active ?? true,
    person: fields.person || 'dad',
    updatedAt: new Date().toISOString()
  }

  // Preserve fills[] and keep the active fill entry in sync with top-level field edits
  if (fields.fills?.length) {
    const t = todayStr()
    const activeIdx = fields.fills.reduce((best, f, i) => {
      if (f.filledDate > t) return best
      if (best === -1) return i
      return f.filledDate > fields.fills[best].filledDate ? i : best
    }, -1)
    med.fills = activeIdx === -1
      ? fields.fills
      : fields.fills.map((f, i) => i !== activeIdx ? f : {
          ...f,
          filledDate: med.filledDate,
          supply: med.supply,
          dose: med.dose,
          frequency: med.frequency,
          frequencyPreset: med.frequencyPreset,
          frequencyCustomCount: med.frequencyCustomCount,
          frequencyCustomEvery: med.frequencyCustomEvery,
          frequencyCustomUnit: med.frequencyCustomUnit,
          pharmacy: med.pharmacy,
          rxNum: med.rxNum,
          doctor: med.doctor,
          instructions: med.instructions,
        })
  }

  await setDoc(doc(db, 'medications', med.id), med)
}

export async function deactivateMed(id) {
  await updateDoc(doc(db, 'medications', id), { active: false })
}

export async function reactivateMed(id) {
  await updateDoc(doc(db, 'medications', id), { active: true })
}

export async function markRefilled(med, overrides = {}) {
  const hasFreq = overrides.frequencyPreset !== undefined
  const fillDate = overrides.filledDate || todayStr()
  const isFuture = fillDate > todayStr()

  const newFill = {
    id: newId(),
    filledDate: fillDate,
    supply: overrides.supply ?? med.supply,
    dose: overrides.dose ?? med.dose ?? '',
    frequency: hasFreq ? computeFrequency(overrides) : med.frequency,
    frequencyPreset: hasFreq ? overrides.frequencyPreset : (med.frequencyPreset || 'once-daily'),
    frequencyCustomCount: hasFreq ? (overrides.frequencyCustomCount || '1') : (med.frequencyCustomCount || '1'),
    frequencyCustomEvery: hasFreq ? (overrides.frequencyCustomEvery || '1') : (med.frequencyCustomEvery || '1'),
    frequencyCustomUnit: hasFreq ? (overrides.frequencyCustomUnit || 'days') : (med.frequencyCustomUnit || 'days'),
    pharmacy: med.pharmacy || '',
    rxNum: med.rxNum || '',
    doctor: med.doctor || '',
    instructions: med.instructions || '',
    createdAt: new Date().toISOString(),
  }

  // Archive current top-level fill if not already in fills[]
  const existingFills = med.fills || []
  const alreadyArchived = existingFills.some(f => f.filledDate === med.filledDate)
  const priorFills = alreadyArchived
    ? existingFills
    : med.filledDate
      ? [...existingFills, {
          id: newId(),
          filledDate: med.filledDate,
          supply: med.supply,
          dose: med.dose || '',
          frequency: med.frequency,
          frequencyPreset: med.frequencyPreset || 'once-daily',
          frequencyCustomCount: med.frequencyCustomCount || '1',
          frequencyCustomEvery: med.frequencyCustomEvery || '1',
          frequencyCustomUnit: med.frequencyCustomUnit || 'days',
          pharmacy: med.pharmacy || '',
          rxNum: med.rxNum || '',
          doctor: med.doctor || '',
          instructions: med.instructions || '',
          createdAt: med.updatedAt || new Date().toISOString(),
        }]
      : existingFills

  const updated = {
    ...med,
    fills: [...priorFills, newFill],
    refillDate: '',
    refillStatus: null,
    updatedAt: new Date().toISOString(),
  }

  // Only promote top-level fields for today/past fills
  if (!isFuture) {
    updated.filledDate = fillDate
    updated.supply = newFill.supply
    updated.dose = newFill.dose
    if (hasFreq) {
      updated.frequency = newFill.frequency
      updated.frequencyPreset = newFill.frequencyPreset
      updated.frequencyCustomCount = newFill.frequencyCustomCount
      updated.frequencyCustomEvery = newFill.frequencyCustomEvery
      updated.frequencyCustomUnit = newFill.frequencyCustomUnit
    }
  }

  await setDoc(doc(db, 'medications', med.id), updated)
}

export async function removeQueuedFill(med, fillId) {
  const updated = {
    ...med,
    fills: (med.fills || []).filter(f => f.id !== fillId),
    updatedAt: new Date().toISOString(),
  }
  await setDoc(doc(db, 'medications', med.id), updated)
}

export async function updateRefillStatus(med, status) {
  const updated = {
    ...med,
    refillStatus: status,
    updatedAt: new Date().toISOString()
  }
  await setDoc(doc(db, 'medications', med.id), updated)
}

export async function saveApt(fields, editId) {
  const apt = {
    id: editId || newId(),
    title: fields.title,
    dateTime: fields.dateTime,
    doctor: fields.doctor,
    location: fields.location,
    covering: fields.covering,
    prep: fields.prep,
    postNotes: fields.postNotes,
    specialty: fields.specialty || '',
    clinicalNoteId: fields.clinicalNoteId || '',
    person: fields.person || 'dad',
    updatedAt: new Date().toISOString()
  }
  await setDoc(doc(db, 'appointments', apt.id), apt)
}

export async function saveClinicalNote(note) {
  await setDoc(doc(db, 'clinicalNotes', note.id), note)
}

export async function delApt(id) {
  await deleteDoc(doc(db, 'appointments', id))
}

export async function addAptFile(aptId, fileMeta) {
  await updateDoc(doc(db, 'appointments', aptId), {
    files: arrayUnion(fileMeta),
    updatedAt: new Date().toISOString(),
  })
}

export async function removeAptFile(aptId, fileMeta) {
  await updateDoc(doc(db, 'appointments', aptId), {
    files: arrayRemove(fileMeta),
    updatedAt: new Date().toISOString(),
  })
}

export async function saveDoctor(fields, editId) {
  const dr = {
    id: editId || newId(),
    name: fields.name,
    specialty: fields.specialty || '',
    affiliation: fields.affiliation || '',
    notes: fields.notes || '',
    imageUrl: fields.imageUrl || '',
    person: fields.person || 'dad',
    updatedAt: new Date().toISOString()
  }
  await setDoc(doc(db, 'careTeam', dr.id), dr)
  return dr.id
}

export async function delDoctor(id) {
  await deleteDoc(doc(db, 'careTeam', id))
}

export async function saveSpecialty(fields, editId) {
  const s = { id: editId || fields.id, label: fields.label }
  await setDoc(doc(db, 'specialties', s.id), s)
}

export async function delSpecialty(id) {
  await deleteDoc(doc(db, 'specialties', id))
}

export async function seedTimeline() {
  const { GUANGUL_MILESTONES, GUANGUL_PHASES } = await import('../data/milestones/guangul-zekiros.js')
  const existing = await getDocs(collection(db, 'milestones'))
  if (!existing.empty) {
    console.warn('seedTimeline: milestones collection already has data, skipping.')
    return
  }
  const batch = writeBatch(db)
  GUANGUL_MILESTONES.forEach(m => batch.set(doc(db, 'milestones', m.id), m))
  GUANGUL_PHASES.forEach(p => batch.set(doc(db, 'phases', p.key), p))
  await batch.commit()
  console.log('seedTimeline: seeded', GUANGUL_MILESTONES.length, 'milestones and', GUANGUL_PHASES.length, 'phases')
}

export async function seedClinicalNotes({ force = false } = {}) {
  const { default: notes } = await import('../data/clinical-notes/txonc_clinical_notes_enriched.json')
  const existing = await getDocs(collection(db, 'clinicalNotes'))
  if (!existing.empty && !force) {
    console.warn('seedClinicalNotes: clinicalNotes collection already has data, skipping. Pass { force: true } to overwrite.')
    return
  }
  const batch = writeBatch(db)
  if (force) existing.docs.forEach(d => batch.delete(d.ref))
  notes.forEach(n => batch.set(doc(db, 'clinicalNotes', n.id), n))
  await batch.commit()
  console.log('seedClinicalNotes: seeded', notes.length, 'notes')
}

export async function seedAppointmentsFromNotes({ force = false } = {}) {
  const { default: notes } = await import('../data/clinical-notes/txonc_clinical_notes_enriched.json')

  // Build set of dates already in appointments collection
  const existing = await getDocs(collection(db, 'appointments'))
  const existingDates = new Set(existing.docs.map(d => (d.data().dateTime || '').slice(0, 10)))

  function aptFromNote(n) {
    const dateKey = n.date?.slice(0, 10) ?? ''
    const lastName = n.author?.split(',')[0]?.trim() ?? ''
    const isTelemedicine = /telehealth|telemedicine/i.test(n.noteName)
    const isPalliative = /palliative/i.test(n.noteName)
    const isConsult = /consult/i.test(n.noteName)
    const title = isPalliative
      ? (isConsult ? 'Palliative Care Consult' : 'Palliative Care Follow Up')
      : (isConsult ? 'Oncology Consult' : 'Oncology Follow Up')
    return {
      id: newId(),
      title,
      dateTime: `${dateKey}T09:00`,
      doctor: `Dr. ${lastName}`,
      location: isTelemedicine ? 'Telehealth' : 'Texas Oncology',
      specialty: isPalliative ? 'palliative' : 'oncology',
      covering: '',
      prep: '',
      postNotes: '',
      clinicalNoteId: n.id,
      updatedAt: new Date().toISOString(),
    }
  }

  const toSeed = force
    ? notes
    : notes.filter(n => !existingDates.has(n.date?.slice(0, 10)))

  if (toSeed.length === 0) {
    console.log('seedAppointmentsFromNotes: all note dates already have appointments, nothing to add.')
    return
  }

  const batch = writeBatch(db)
  toSeed.forEach(n => {
    const apt = aptFromNote(n)
    batch.set(doc(db, 'appointments', apt.id), apt)
  })
  await batch.commit()
  console.log('seedAppointmentsFromNotes: created', toSeed.length, 'appointments')
}

export async function cleanupAptType() {
  const snap = await getDocs(collection(db, 'appointments'))
  const toClean = snap.docs.filter(d => d.data().type !== undefined)
  if (toClean.length === 0) {
    console.log('cleanupAptType: nothing to clean')
    return
  }
  const batch = writeBatch(db)
  toClean.forEach(d => batch.update(d.ref, { type: deleteField() }))
  await batch.commit()
  console.log(`cleanupAptType: removed type field from ${toClean.length} appointments`)
}

export async function seedSpecialties() {
  const existing = await getDocs(collection(db, 'specialties'))
  if (!existing.empty) {
    console.warn('seedSpecialties: specialties collection already has data, skipping.')
    return
  }
  const data = [
    { id: 'oncology',   label: 'Oncology' },
    { id: 'palliative', label: 'Palliative' },
    { id: 'liver',      label: 'Liver' },
    { id: 'kidney',     label: 'Kidney' },
  ]
  await Promise.all(data.map(s => setDoc(doc(db, 'specialties', s.id), s)))
  console.log('seedSpecialties: done')
}

export async function saveTask(fields, editId) {
  const status = fields.status || (fields.done ? 'done' : 'todo')
  const task = {
    id: editId || newId(),
    title: fields.title,
    description: fields.description || '',
    doctorIds: fields.doctorIds || [],
    assigneeUids: fields.assigneeUids || [],
    dueDate: fields.dueDate || '',
    priority: fields.priority || 'medium',
    category: fields.category || '',
    status,
    done: status === 'done',
    person: fields.person || 'dad',
    updatedAt: new Date().toISOString()
  }
  if (fields.parentId) task.parentId = fields.parentId
  await setDoc(doc(db, 'tasks', task.id), task)
}

export async function updateTaskFields(taskId, fields) {
  await updateDoc(doc(db, 'tasks', taskId), {
    ...fields,
    updatedAt: new Date().toISOString()
  })
}

export async function delTask(id, allTasks = []) {
  const childIds = allTasks.filter(t => t.parentId === id).map(t => t.id)
  await Promise.all([
    deleteDoc(doc(db, 'tasks', id)),
    ...childIds.map(cid => deleteDoc(doc(db, 'tasks', cid)))
  ])
}

export async function updateTaskAssignees(task, assigneeUids) {
  await updateDoc(doc(db, 'tasks', task.id), {
    assigneeUids,
    updatedAt: new Date().toISOString()
  })
}

export async function updateTaskStatus(task, status) {
  await updateDoc(doc(db, 'tasks', task.id), {
    status,
    done: status === 'done',
    updatedAt: new Date().toISOString()
  })
}

export async function addComment(taskId, comment) {
  await updateDoc(doc(db, 'tasks', taskId), {
    comments: arrayUnion(comment),
    updatedAt: new Date().toISOString()
  })
}

export async function deleteComment(task, commentId) {
  if (!task?.id) return
  const comments = (task.comments || []).filter(c => c.id !== commentId)
  await updateDoc(doc(db, 'tasks', task.id), { comments, updatedAt: new Date().toISOString() })
}

export async function saveFcmToken(uid, token, deviceInfo = {}) {
  const userRef = doc(db, 'users', uid)
  const snap = await getDoc(userRef)
  const existing = snap.exists() ? (snap.data().fcmTokens || []) : []

  // Replace entry for this token if it exists, otherwise append
  const filtered = existing.filter(e => (typeof e === 'string' ? e : e.token) !== token)
  const entry = { token, ...deviceInfo, updatedAt: new Date().toISOString() }

  await setDoc(userRef, {
    fcmTokens: [...filtered, entry],
    fcmTokenUpdatedAt: new Date().toISOString(),
  }, { merge: true })
}

export async function upsertUser(firebaseUser) {
  await setDoc(doc(db, 'users', firebaseUser.uid), {
    uid: firebaseUser.uid,
    displayName: firebaseUser.displayName || firebaseUser.email,
    email: firebaseUser.email,
    lastSignIn: new Date().toISOString()
  }, { merge: true })
}

export function exportCSV(meds) {
  const rows = [['Person', 'Generic Name', 'Brand Name', 'Dose', 'Freq/day', 'Last Filled', 'Supply', 'Refill Date', 'Pharmacy', 'Rx #', 'Doctor', 'Instructions']]
  meds.forEach(m => rows.push([m.person || 'dad', m.name, m.brandName || '', m.dose, m.frequency, m.filledDate, m.supply, m.refillDate, m.pharmacy, m.rxNum, m.doctor, m.instructions]))
  dl('familycarehub-medications.csv', rows.map(r => r.map(c => '"' + String(c ?? '').replace(/"/g, '""') + '"').join(',')).join('\n'), 'text/csv')
}

export function exportJSON(meds) {
  dl('familycarehub-backup.json', JSON.stringify(meds, null, 2), 'application/json')
}

// ── Hospital stays ────────────────────────────────────────────────────────────

export async function saveHospitalStay(fields, editId) {
  const id = editId || newId()
  const updatedAt = new Date().toISOString()
  if (editId) {
    await updateDoc(doc(db, 'hospitalStays', id), {
      person: fields.person || 'dad',
      hospital: fields.hospital || '',
      department: fields.department || '',
      reason: fields.reason || '',
      admissionDate: fields.admissionDate || todayStr(),
      dischargeDate: fields.dischargeDate || null,
      updatedAt,
    })
  } else {
    await setDoc(doc(db, 'hospitalStays', id), {
      id,
      person: fields.person || 'dad',
      hospital: fields.hospital || '',
      department: fields.department || '',
      reason: fields.reason || '',
      admissionDate: fields.admissionDate || todayStr(),
      dischargeDate: null,
      dailyLogs: [],
      updatedAt,
    })
  }
}

export async function saveDailyLog(stayId, log, existingLog) {
  const ref = doc(db, 'hospitalStays', stayId)
  const newLog = { ...log, id: log.id || newId() }
  if (existingLog) {
    await updateDoc(ref, { dailyLogs: arrayRemove(existingLog) })
  }
  await updateDoc(ref, {
    dailyLogs: arrayUnion(newLog),
    updatedAt: new Date().toISOString(),
  })
  return newLog
}

export async function deleteDailyLog(stayId, log) {
  await updateDoc(doc(db, 'hospitalStays', stayId), {
    dailyLogs: arrayRemove(log),
    updatedAt: new Date().toISOString(),
  })
}

export async function addHospitalMedLog(stayId, entry) {
  const newEntry = { ...entry, id: entry.id || newId() }
  await updateDoc(doc(db, 'hospitalStays', stayId), {
    medLogs: arrayUnion(newEntry),
    updatedAt: new Date().toISOString(),
  })
  return newEntry
}

export async function deleteHospitalMedLog(stayId, entry) {
  await updateDoc(doc(db, 'hospitalStays', stayId), {
    medLogs: arrayRemove(entry),
    updatedAt: new Date().toISOString(),
  })
}

export async function addStayMed(stayId, medData) {
  const entry = { ...medData, id: medData.id || newId(), addedAt: new Date().toISOString() }
  await updateDoc(doc(db, 'hospitalStays', stayId), {
    stayMeds: arrayUnion(entry),
    updatedAt: new Date().toISOString(),
  })
  return entry
}

export async function bulkAddStayMeds(stayId, medsData) {
  const entries = medsData.map(m => ({ ...m, id: newId(), addedAt: new Date().toISOString() }))
  await updateDoc(doc(db, 'hospitalStays', stayId), {
    stayMeds: arrayUnion(...entries),
    updatedAt: new Date().toISOString(),
  })
  return entries
}

export async function removeStayMed(stayId, medObj) {
  await updateDoc(doc(db, 'hospitalStays', stayId), {
    stayMeds: arrayRemove(medObj),
    updatedAt: new Date().toISOString(),
  })
}

export async function saveTreatmentSummary(stayId, problems) {
  await updateDoc(doc(db, 'hospitalStays', stayId), {
    treatmentSummary: { problems, updatedAt: new Date().toISOString() },
    updatedAt: new Date().toISOString(),
  })
}

export async function clearTreatmentSummary(stayId) {
  await updateDoc(doc(db, 'hospitalStays', stayId), {
    treatmentSummary: deleteField(),
    updatedAt: new Date().toISOString(),
  })
}

export async function addDoctorNote(stayId, noteData) {
  const entry = { ...noteData, id: noteData.id || newId(), uploadedAt: new Date().toISOString() }
  await updateDoc(doc(db, 'hospitalStays', stayId), {
    doctorNotes: arrayUnion(entry),
    updatedAt: new Date().toISOString(),
  })
  return entry
}

export async function deleteDoctorNote(stayId, noteObj) {
  await updateDoc(doc(db, 'hospitalStays', stayId), {
    doctorNotes: arrayRemove(noteObj),
    updatedAt: new Date().toISOString(),
  })
}

export async function addTestResult(stayId, resultData) {
  const entry = { ...resultData, id: resultData.id || newId(), uploadedAt: new Date().toISOString() }
  await updateDoc(doc(db, 'hospitalStays', stayId), {
    testResults: arrayUnion(entry),
    updatedAt: new Date().toISOString(),
  })
  return entry
}

export async function deleteTestResult(stayId, resultObj) {
  await updateDoc(doc(db, 'hospitalStays', stayId), {
    testResults: arrayRemove(resultObj),
    updatedAt: new Date().toISOString(),
  })
}

export async function addStayTeamMember(stayId, memberData) {
  const entry = { ...memberData, id: memberData.id || newId(), addedAt: new Date().toISOString() }
  await updateDoc(doc(db, 'hospitalStays', stayId), {
    stayTeam: arrayUnion(entry),
    updatedAt: new Date().toISOString(),
  })
  return entry
}

export async function deleteStayTeamMember(stayId, memberObj) {
  await updateDoc(doc(db, 'hospitalStays', stayId), {
    stayTeam: arrayRemove(memberObj),
    updatedAt: new Date().toISOString(),
  })
}

export async function updateStayMed(stayId, oldMed, updates) {
  const ref = doc(db, 'hospitalStays', stayId)
  const updated = { ...oldMed, ...updates }
  await updateDoc(ref, { stayMeds: arrayRemove(oldMed), updatedAt: new Date().toISOString() })
  await updateDoc(ref, { stayMeds: arrayUnion(updated), updatedAt: new Date().toISOString() })
}

export async function updateStayTeamMember(stayId, oldMember, updates) {
  const ref = doc(db, 'hospitalStays', stayId)
  const updated = { ...oldMember, ...updates }
  await updateDoc(ref, { stayTeam: arrayRemove(oldMember), updatedAt: new Date().toISOString() })
  await updateDoc(ref, { stayTeam: arrayUnion(updated), updatedAt: new Date().toISOString() })
}

// Collections whose documents carry a `person` field (default 'dad' when absent).
export const PERSON_COLLECTIONS = ['medications', 'appointments', 'tasks', 'careTeam', 'hospitalStays']

function docPerson(data) {
  return data.person || 'dad'
}

async function forEachPersonDoc(person, fn) {
  for (const name of PERSON_COLLECTIONS) {
    const snap = await getDocs(collection(db, name))
    const matches = snap.docs.filter(d => docPerson(d.data()) === person)
    for (let i = 0; i < matches.length; i += 400) {
      const batch = writeBatch(db)
      matches.slice(i, i + 400).forEach(d => fn(batch, name, d))
      await batch.commit()
    }
  }
}

// Returns { collection: { active, deleted } } counts for the given person.
export async function countPersonData(person) {
  const result = {}
  for (const name of PERSON_COLLECTIONS) {
    const snap = await getDocs(collection(db, name))
    const mine = snap.docs.filter(d => docPerson(d.data()) === person)
    result[name] = {
      active: mine.filter(d => !d.data().deletedAt).length,
      deleted: mine.filter(d => d.data().deletedAt).length,
    }
  }
  return result
}

// Soft delete: mark every active record for `person` with a deletedAt timestamp.
export async function softDeletePersonData(person) {
  const ts = new Date().toISOString()
  await forEachPersonDoc(person, (batch, name, d) => {
    if (!d.data().deletedAt) batch.update(doc(db, name, d.id), { deletedAt: ts })
  })
}

// Restore: clear deletedAt on every soft-deleted record for `person`.
export async function restorePersonData(person) {
  await forEachPersonDoc(person, (batch, name, d) => {
    if (d.data().deletedAt) batch.update(doc(db, name, d.id), { deletedAt: deleteField() })
  })
}

// Hard delete: permanently remove every record for `person` (active or soft-deleted).
export async function hardDeletePersonData(person) {
  await forEachPersonDoc(person, (batch, name, d) => {
    batch.delete(doc(db, name, d.id))
  })
}

export async function importMeds(file, existingMeds) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = async ev => {
      try {
        const data = JSON.parse(ev.target.result)
        if (!Array.isArray(data)) throw new Error('Not an array')
        const have = new Set(existingMeds.map(m => m.id))
        const toAdd = data.filter(m => !have.has(m.id))
        await Promise.all(toAdd.map(m => setDoc(doc(db, 'medications', m.id), m)))
        resolve(toAdd.length)
      } catch {
        reject(new Error('Invalid backup file.'))
      }
    }
    reader.readAsText(file)
  })
}
