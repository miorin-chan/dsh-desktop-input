import { withKnobsLabels } from '@miorin/dsh-plugin-knobs-ui'

export const NS = 'dsh-desktop-input'

export const LABELS = withKnobsLabels({
  en: {
    heading: 'Floating editor',
    autoDictate: 'Start voice input on open',
    autoDictateHint: 'Starts dictation automatically when you open an empty floating editor. Existing drafts stay in editing mode, and typing stays ready if no speech service is available.',
  },
  zh: {
    heading: '输入浮窗',
    autoDictate: '打开时默认语音输入',
    autoDictateHint: '唤起空浮窗时自动开始听写。已有未上屏草稿时保留编辑状态，无可用语音服务时保持文字输入。',
  },
  ja: {
    heading: 'フローティング入力',
    autoDictate: '開いたときに音声入力を開始',
    autoDictateHint: '空のフローティング入力を開くと自動で音声入力を開始します。下書きが残っている場合は編集状態を保ち、利用可能な音声サービスがないときはテキスト入力のまま開きます。',
  },
  de: {
    heading: 'Eingabefenster',
    autoDictate: 'Spracheingabe beim Öffnen starten',
    autoDictateHint: 'Startet das Diktat automatisch, wenn Sie ein leeres Eingabefenster öffnen. Vorhandene Entwürfe bleiben im Bearbeitungsmodus; ohne verfügbaren Sprachdienst bleibt die Texteingabe aktiv.',
  },
  es: {
    heading: 'Editor flotante',
    autoDictate: 'Iniciar entrada de voz al abrir',
    autoDictateHint: 'Inicia el dictado automáticamente al abrir el editor flotante vacío. Los borradores guardados permanecen en modo de edición y, si no hay un servicio de voz disponible, puede escribir de inmediato.',
  },
  fr: {
    heading: 'Éditeur flottant',
    autoDictate: 'Démarrer la saisie vocale à l’ouverture',
    autoDictateHint: 'Démarre automatiquement la dictée lorsque vous ouvrez un éditeur flottant vide. Les brouillons en cours restent en mode édition et la saisie au clavier reste prête si aucun service vocal n’est disponible.',
  },
  pt: {
    heading: 'Editor flutuante',
    autoDictate: 'Iniciar entrada de voz ao abrir',
    autoDictateHint: 'Inicia o ditado automaticamente ao abrir o editor flutuante vazio. Rascunhos existentes permanecem em modo de edição e a digitação continua pronta se nenhum serviço de voz estiver disponível.',
  },
  ru: {
    heading: 'Плавающий редактор',
    autoDictate: 'Начинать голосовой ввод при открытии',
    autoDictateHint: 'Автоматически начинает диктовку при открытии пустого плавающего редактора. Сохранённые черновики остаются в режиме правки, а без доступной службы распознавания сразу работает ввод текста.',
  },
})

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    [NS]: keyof typeof LABELS.en
  }
}
