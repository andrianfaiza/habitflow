import { useCallback, useEffect, useState } from 'react'
import { useAuth } from './useAuth'
import * as taskService from '../services/taskService'

// Manages the task list: initial load plus create / update / delete actions.
// Toggle and delete use optimistic updates with rollback on failure.
export function useTasks() {
  const { user } = useAuth()
  const [tasks, setTasks] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    if (!user) {
      setTasks([])
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      // Advance completed recurring tasks first (best-effort) so the list we
      // fetch below already reflects the next occurrence of each series.
      try {
        await taskService.advanceCompletedRecurrences(user.id)
      } catch (recurrenceErr) {
        console.error('Recurrence pass failed', recurrenceErr)
      }
      setTasks(await taskService.fetchTasks(user.id))
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [user])

  useEffect(() => {
    // Fetch tasks on mount and whenever the authenticated user changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
  }, [load])

  const addTask = useCallback(
    async (payload) => {
      const created = await taskService.createTask(user.id, payload)
      setTasks((prev) => [created, ...prev])
      return created
    },
    [user],
  )

  const updateTask = useCallback(
    async (id, payload) => {
      // Capture the previous value inside the updater so the snapshot is
      // always the freshest state, even when two updates happen back-to-back
      // before React re-renders. A failed request rolls back only this item.
      let previousTask = null
      setTasks((prev) => {
        previousTask = prev.find((task) => task.id === id) ?? null
        return prev.map((task) => (task.id === id ? { ...task, ...payload } : task))
      })
      try {
        await taskService.updateTask(id, payload)
      } catch (err) {
        if (previousTask) {
          setTasks((prev) => prev.map((task) => (task.id === id ? previousTask : task)))
        }
        throw err
      }
    },
    [],
  )

  const toggleTask = useCallback(
    async (task) => {
      // Deterministic single-item toggle: the same value goes to the UI and
      // the server, and a failure rolls back only this task.
      const nextCompleted = !task.is_completed
      setTasks((prev) =>
        prev.map((item) => (item.id === task.id ? { ...item, is_completed: nextCompleted } : item)),
      )
      try {
        await taskService.updateTask(task.id, { is_completed: nextCompleted })
      } catch (err) {
        setTasks((prev) =>
          prev.map((item) =>
            item.id === task.id ? { ...item, is_completed: task.is_completed } : item,
          ),
        )
        throw err
      }
    },
    [],
  )

  const removeTask = useCallback(
    async (id) => {
      let removed = null
      let removedIndex = -1
      setTasks((prev) => {
        removedIndex = prev.findIndex((task) => task.id === id)
        removed = removedIndex >= 0 ? prev[removedIndex] : null
        return removedIndex >= 0 ? prev.filter((task) => task.id !== id) : prev
      })
      try {
        await taskService.deleteTask(id)
      } catch (err) {
        if (removed) {
          // Restore the task at its original position without clobbering
          // concurrent changes to other tasks.
          setTasks((prev) => {
            if (prev.some((task) => task.id === removed.id)) return prev
            const copy = [...prev]
            copy.splice(Math.max(removedIndex, 0), 0, removed)
            return copy
          })
        }
        throw err
      }
    },
    [],
  )

  return { tasks, loading, error, setError, reload: load, addTask, updateTask, toggleTask, removeTask }
}
