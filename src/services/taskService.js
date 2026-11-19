import { supabase } from '../lib/supabaseClient'
import { addDays, toDateKey, todayKey } from '../utils/dateUtils'

const TABLE = 'tasks'

// Returns all tasks for the given user. RLS also restricts rows to auth.uid().
export async function fetchTasks(userId) {
  const { data, error } = await supabase
    .from(TABLE)
    .select('*')
    .eq('user_id', userId)
    .order('is_completed', { ascending: true })
    .order('due_date', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: false })

  if (error) throw error
  return data ?? []
}

// Creates a task owned by the given user.
export async function createTask(userId, payload) {
  const { data, error } = await supabase
    .from(TABLE)
    .insert({ ...payload, user_id: userId })
    .select()
    .single()

  if (error) throw error
  return data
}

// Updates a task by id and returns the updated row.
export async function updateTask(id, payload) {
  const { data, error } = await supabase
    .from(TABLE)
    .update(payload)
    .eq('id', id)
    .select()
    .single()

  if (error) throw error
  return data
}

// Deletes a task by id.
export async function deleteTask(id) {
  const { error } = await supabase.from(TABLE).delete().eq('id', id)
  if (error) throw error
}

// Returns the next due date for a recurring task, or null when the task does
// not repeat. Monthly occurrences clamp to the last valid day of the month.
function nextOccurrence(dateKey, recurrence) {
  if (recurrence === 'daily') return addDays(dateKey, 1)
  if (recurrence === 'weekly') return addDays(dateKey, 7)
  if (recurrence === 'monthly') {
    const [year, month, day] = dateKey.split('-').map(Number)
    const target = new Date(year, month, 1) // month is 1-based, so this is next month
    const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
    return toDateKey(new Date(target.getFullYear(), target.getMonth(), Math.min(day, lastDay)))
  }
  return null
}

// Recurrence engine: when a recurring task is completed and its due date has
// been reached, schedule the next occurrence and reset it to "not completed".
// The optional recurrence_end_date stops the series once the next date passes
// it. Runs best-effort; individual failures never break the task list load.
export async function advanceCompletedRecurrences(userId) {
  const today = todayKey()

  const { data: candidates, error } = await supabase
    .from(TABLE)
    .select('*')
    .eq('user_id', userId)
    .eq('is_completed', true)
    .not('recurrence', 'is', null)
    .not('due_date', 'is', null)
    .lte('due_date', today)

  if (error) throw error

  for (const task of candidates ?? []) {
    const next = nextOccurrence(task.due_date, task.recurrence)
    if (!next) continue

    // The series ends: drop the recurrence so the task stays completed.
    if (task.recurrence_end_date && next > task.recurrence_end_date) {
      await supabase
        .from(TABLE)
        .update({ recurrence: null, recurrence_end_date: null })
        .eq('id', task.id)
      continue
    }

    const { error: updateError } = await supabase
      .from(TABLE)
      .update({ due_date: next, is_completed: false })
      .eq('id', task.id)
    if (updateError) console.error('Could not advance recurring task', task.id, updateError)
  }
}
