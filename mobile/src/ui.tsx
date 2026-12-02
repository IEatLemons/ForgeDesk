import { useState, type ReactNode } from 'react'
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

export const colors = {
  background: '#F1F4F8', paper: '#FFFFFF', ink: '#142133', muted: '#546477',
  border: '#DDE5EF', blue: '#2558D9', tint: '#E8EFFF', success: '#176344', danger: '#A52638'
}

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  fill: { flex: 1 },
  body: { padding: 20, paddingBottom: 32, gap: 14 },
  header: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 12, gap: 6, backgroundColor: colors.paper },
  title: { color: colors.ink, fontSize: 29, fontWeight: '800', letterSpacing: -0.8 },
  heading: { color: colors.ink, fontSize: 18, fontWeight: '700' },
  text: { color: colors.ink, fontSize: 16, lineHeight: 24 },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 21 },
  error: { color: colors.danger, fontSize: 14, lineHeight: 21 },
  card: { backgroundColor: colors.paper, borderRadius: 16, padding: 16, gap: 7, borderWidth: 1, borderColor: colors.border },
  row: { flexDirection: 'row', alignItems: 'center', gap: 9, flexWrap: 'wrap' },
  spread: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  tabBar: { flexDirection: 'row', backgroundColor: colors.paper, borderTopWidth: 1, borderColor: colors.border, gap: 10, paddingHorizontal: 20, paddingTop: 8 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 48, borderRadius: 14 },
  tabActive: { backgroundColor: colors.tint },
  selectedText: { color: colors.blue, fontWeight: '700' },
  button: { justifyContent: 'center', alignItems: 'center', minHeight: 44, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 11, backgroundColor: colors.tint },
  primaryButton: { backgroundColor: colors.blue },
  buttonText: { color: colors.blue, fontSize: 15, fontWeight: '700' },
  primaryText: { color: colors.paper },
  faint: { opacity: 0.45 },
  field: { gap: 6 },
  input: { backgroundColor: colors.paper, borderWidth: 1, borderColor: colors.border, borderRadius: 11, minHeight: 46, color: colors.ink, fontSize: 16, paddingHorizontal: 12, paddingVertical: 10 },
  multiline: { minHeight: 100, textAlignVertical: 'top' },
  choice: { minHeight: 45, backgroundColor: colors.paper, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: colors.border },
  camera: { height: 310, borderRadius: 18, overflow: 'hidden', backgroundColor: colors.ink },
  chip: { color: colors.blue, backgroundColor: colors.tint, borderRadius: 6, overflow: 'hidden', alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 4, fontSize: 13, fontWeight: '700' }
})

export function Button({ label, onPress, primary, disabled }: {
  label: string; onPress: () => void; primary?: boolean; disabled?: boolean
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, primary && styles.primaryButton, (disabled || pressed) && styles.faint]}>
    <Text style={[styles.buttonText, primary && styles.primaryText]}>{label}</Text>
  </Pressable>
}

export function Field({ label, multiline, ...props }: TextInputProps & { label: string }) {
  return <View style={styles.field}>
    <Text style={styles.muted}>{label}</Text>
    <TextInput accessibilityLabel={label} placeholderTextColor={colors.muted} multiline={multiline}
      style={[styles.input, multiline && styles.multiline]} {...props} />
  </View>
}

export function Card({ children, onPress }: { children: ReactNode; onPress?: () => void }) {
  if (!onPress) return <View style={styles.card}>{children}</View>
  return <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.card, pressed && styles.faint]}>{children}</Pressable>
}

type Choice = { id: string; name: string }

export function Picker({ label, items, selected, onChange, multiple, disabled, clearable = true }: {
  label: string; items: Choice[]; selected: string[]; onChange: (ids: string[]) => void; multiple?: boolean; disabled?: boolean; clearable?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const names = selected.map(id => items.find(item => item.id === id)?.name).filter(Boolean)
  return <View style={styles.field}>
    <Text style={styles.muted}>{label}</Text>
    <Button label={names.join('、') || '未选择'} disabled={disabled} onPress={() => { setSearch(''); setOpen(true) }} />
    <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
      <SafeAreaView style={styles.screen}>
        <View style={styles.header}>
          <View style={styles.spread}><Text style={styles.heading}>{label}</Text><Button label="完成" onPress={() => setOpen(false)} /></View>
          <Field label="搜索选项" value={search} onChangeText={setSearch} />
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
          {!multiple && clearable && <Button label="清除选择" onPress={() => { onChange([]); setOpen(false) }} />}
          {items.filter(item => item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())).map(item => {
            const active = selected.includes(item.id)
            return <Pressable key={item.id} accessibilityRole={multiple ? 'checkbox' : 'radio'} accessibilityState={{ checked: active }}
              style={[styles.choice, active && styles.tabActive]} onPress={() => {
                onChange(multiple ? active ? selected.filter(id => id !== item.id) : [...selected, item.id] : [item.id])
                if (!multiple) setOpen(false)
              }}><Text style={[styles.text, active && styles.selectedText]}>{item.name}</Text></Pressable>
          })}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  </View>
}
