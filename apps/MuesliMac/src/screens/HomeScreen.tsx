import { useCallback, useEffect, useState } from "react"
import { ScrollView, StyleSheet, Text, View } from "react-native"

import { store, storeAvailable, type DashboardStats } from "../native/store"
import { theme } from "../theme"

function humanDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 60) {
    return `${minutes} min`
  }
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

export function HomeScreen() {
  const [stats, setStats] = useState<DashboardStats | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    if (!storeAvailable) {
      setError("MuesliStore is not linked")
      return
    }
    store.stats().then(setStats, (reason: Error) => setError(reason.message))
  }, [])

  useEffect(load, [load])

  if (stats === null) {
    return (
      <View style={styles.screen}>
        <Text style={styles.title}>Home</Text>
        {error === null ? null : <Text style={styles.error}>{error}</Text>}
      </View>
    )
  }

  const tiles: Array<[string, string]> = [
    ["Meetings", String(stats.meetings)],
    ["Recorded", humanDuration(stats.totalMs)],
    ["Words", stats.words.toLocaleString()],
    ["Action items", String(stats.actions)],
    ["Decisions", String(stats.decisions)],
    ["Languages", String(stats.languages.length)],
  ]

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Text style={styles.title}>Home</Text>
      <View style={styles.grid}>
        {tiles.map(([label, value]) => (
          <View key={label} style={styles.tile}>
            <Text style={styles.tileValue}>{value}</Text>
            <Text style={styles.tileLabel}>{label}</Text>
          </View>
        ))}
      </View>
      {stats.languages.length === 0 ? null : (
        <View style={styles.card}>
          <Text style={styles.label}>Languages</Text>
          <Text style={styles.body}>{stats.languages.join(", ")}</Text>
        </View>
      )}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    padding: 32,
    gap: 16,
  },
  title: {
    color: theme.foreground,
    fontSize: 24,
    fontWeight: "600",
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
  },
  tile: {
    backgroundColor: theme.surface,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    padding: 16,
    minWidth: 140,
    gap: 4,
  },
  tileValue: {
    color: theme.foreground,
    fontSize: 22,
    fontWeight: "600",
  },
  tileLabel: {
    color: theme.muted,
    fontSize: 12,
  },
  card: {
    backgroundColor: theme.surface,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    padding: 14,
    gap: 6,
  },
  label: {
    color: theme.muted,
    fontSize: 11,
    fontWeight: "600",
    textTransform: "uppercase",
  },
  body: {
    color: theme.foreground,
    fontSize: 13,
  },
  error: {
    color: theme.danger,
    fontSize: 13,
  },
})
