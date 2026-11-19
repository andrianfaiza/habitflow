import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from './useAuth'
import * as habitService from '../services/habitService'
import { calculateStreaks } from '../utils/streakUtils'
import { todayKey } from '../utils/dateUtils'

// Manages habits and their daily logs, and derives streak stats per habit.
export function useHabits() {
  const { user } = useAuth()
  const [habits, setHabits] = useState([])
  const [logs, setLogs] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    if (!user) {
      setHabits([])
      setLogs([])
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const [nextHabits, nextLogs] = await Promise.all([
        habitService.fetchHabits(user.id),
        habitService.fetchHabitLogs(user.id),
      ])
      setHabits(nextHabits)
      setLogs(nextLogs)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [user])

  useEffect(() => {
    // Fetch habits and logs on mount and whenever the user changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
  }, [load])

  // Habit list enriched with computed current/best streaks. referenceKey
  // re-evaluates each minute so a tab left open across midnight does not
  // display yesterday's streak numbers.
  const [referenceKey, setReferenceKey] = useState(() => todayKey())
  useEffect(() => {
    const timer = setInterval(() => setReferenceKey(todayKey()), 60_000)
    return () => clearInterval(timer)
  }, [])

  const habitsWithStats = useMemo(() => {
    return habits.map((habit) => {
      const habitLogs = logs
        .filter((log) => log.habit_id === habit.id)
        .map((log) => log.completed_date)
      const { currentStreak, bestStreak } = calculateStreaks(habitLogs, referenceKey)
      return { ...habit, currentStreak, bestStreak }
    })
  }, [habits, logs, referenceKey])

  const addHabit = useCallback(
    async (payload) => {
      const created = await habitService.createHabit(user.id, payload)
      setHabits((prev) => [...prev, created])
      return created
    },
    [user],
  )

  const updateHabit = useCallback(
    async (id, payload) => {
      // Capture the previous value inside the updater so the snapshot is
      // always the freshest state, even when two updates happen back-to-back
      // before React re-renders. A failed request rolls back only this item.
      let previous = null
      setHabits((prev) => {
        previous = prev.find((habit) => habit.id === id) ?? null
        return prev.map((habit) => (habit.id === id ? { ...habit, ...payload } : habit))
      })
      try {
        await habitService.updateHabit(id, payload)
      } catch (err) {
        if (previous) {
          setHabits((prev) => prev.map((habit) => (habit.id === id ? previous : habit)))
        }
        throw err
      }
    },
    [],
  )

  const removeHabit = useCallback(
      async (id) => {
        let removed = null
        let removedIndex = -1
        let removedLogs = null
        setHabits((prev) => {
          removedIndex = prev.findIndex((habit) => habit.id === id)
          removed = removedIndex >= 0 ? prev[removedIndex] : null
          return removedIndex >= 0 ? prev.filter((habit) => habit.id !== id) : prev
        })
        setLogs((prev) => {
          removedLogs = prev.filter((log) => log.habit_id === id)
          return prev.filter((log) => log.habit_id !== id)
        })
        try {
          await habitService.deleteHabit(id)
        } catch (err) {
          if (removed) {
            setHabits((prev) => {
              if (prev.some((habit) => habit.id === removed.id)) return prev
              const copy = [...prev]
              copy.splice(Math.max(removedIndex, 0), 0, removed)
              return copy
            })
          }
          if (removedLogs) {
            setLogs((prev) => [...prev, ...removedLogs])
          }
          throw err
        }
      },
      [],
    )

  // Toggles a habit check-in for a specific date key with optimistic UI.
    const toggleCheckIn = useCallback(
      async (habit, dateKey = todayKey()) => {
        const tempId = `temp-${habit.id}-${dateKey}`
        // Compute `alreadyChecked` inside the updater so two rapid calls see
        // the latest logs, and save the freshest logs snapshot for rollback.
        let alreadyChecked = false
        let savedSnapshot = null
        setLogs((prev) => {
          savedSnapshot = prev
          alreadyChecked = prev.some((log) => log.habit_id === habit.id && log.completed_date === dateKey)
          return alreadyChecked
            ? prev.filter((log) => !(log.habit_id === habit.id && log.completed_date === dateKey))
            : [...prev, { id: tempId, habit_id: habit.id, user_id: user.id, completed_date: dateKey }]
        })
        try {
          if (alreadyChecked) {
            await habitService.undoHabitCheckIn(habit.id, dateKey)
            return
          }
          const saved = await habitService.checkInHabit(habit.id, user.id, dateKey)
          if (saved) setLogs((prev) => prev.map((log) => (log.id === tempId ? saved : log)))
        } catch (err) {
          if (savedSnapshot) setLogs(savedSnapshot)
          throw err
        }
      },
      [user],
    )

  return {
    habits: habitsWithStats,
    logs,
    loading,
    error,
    setError,
    reload: load,
    addHabit,
    updateHabit,
    removeHabit,
    toggleCheckIn,
  }
}
