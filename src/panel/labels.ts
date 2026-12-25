export interface Labels {
  title: string
  copy: string
  permission: string
  settings: string
  unsupported: string
  hidden: string
  protected: string
  changed: string
  uncertain: string
  manual: string
  cloud: string
  draft: string
  sample: string
  merge: string
  insert: string
  ready: string
  skipped: string
  unchanged: string
  more: string
  paste: string
  close: string
  placeholder: string
  unconfirmed: string
  compatibleReady: string
  multiline: string
  posted: string
}

export type Language = 'en' | 'zh' | 'ja' | 'de' | 'es' | 'fr' | 'pt' | 'ru'

const labels: Record<Language, Labels> = {
  en: {
    manual: 'This draft cannot be inserted in one step. Copy it manually.',
    cloud: 'Stopping dictation sends this recording to the selected cloud service. Cancel to discard it.',
    more: 'More actions', paste: 'Paste', close: 'Close', placeholder: 'Type or paste text',
    title: 'DSH Desktop Input',
    draft: 'Draft', sample: 'Open the A P I for D S H.',
    copy: 'Copy draft', permission: 'Allow Accessibility access to insert text.', settings: 'Open Settings',
    unsupported: 'Focus an editable field, then reopen the panel.', protected: 'This field is protected.',
    changed: 'The destination changed. Reopen the panel at the new position.', uncertain: 'Check the destination before trying again. Insertion could not be verified.',
    merge: 'Join acronyms', insert: 'Insert text', ready: 'Enter to insert · Shift+Enter for a new line',
    skipped: 'Glossary unavailable. Acronym merging was skipped.', unchanged: 'No acronyms to join.',
    unconfirmed: 'Field not confirmed', compatibleReady: 'Enter to insert · Single line only',
    hidden: 'Can’t detect this app’s text field. Allow inserting anyway in the plugin settings, or copy the draft manually.',
    multiline: 'Only a single line can be inserted when the text field can’t be detected. Remove the line breaks first.',
    posted: 'This text was already passed to the app, but insertion could not be verified. Check the original field first. Typing or dictating replaces it; Enter inserts it again.',
  },
  zh: {
    manual: '这段文字无法一次上屏，请手动复制。',
    cloud: '停止听写后，本次录音将发送给所选云端服务。取消听写可丢弃录音。',
    more: '更多操作', paste: '粘贴', close: '关闭', placeholder: '输入或粘贴文字',
    title: 'DSH 桌面输入',
    draft: '草稿', sample: '打开 D S H 的 A P I。',
    copy: '复制草稿', permission: '允许辅助功能访问后才能上屏。', settings: '打开设置',
    unsupported: '请先点进可编辑的输入框，再唤起浮窗。', protected: '此处受保护，无法上屏。',
    changed: '目标已变动，请在新位置重新唤起浮窗。', uncertain: '无法确认是否已写入，请先检查原位置，避免重复。',
    merge: '合并缩写', insert: '上屏', ready: 'Enter 上屏 · Shift+Enter 换行',
    skipped: '无法读取术语设置，已跳过缩写合并。',
    unchanged: '没有可合并的缩写',
    unconfirmed: '未确认输入框', compatibleReady: 'Enter 上屏 · 仅支持单行',
    hidden: '识别不到此应用的输入框。可在插件设置中允许仍然上屏，或手动复制草稿。',
    multiline: '识别不到输入框时只能上屏单行，请先去掉换行。',
    posted: '这段文字已交给应用，但无法确认是否写入，先到原输入框核对。直接输入或听写会替换它，按 Enter 会再次上屏。',
  },
  ja: {
    manual: '一度に挿入できません。手動でコピーしてください。',
    cloud: '停止すると録音が選択したクラウドサービスに送信されます。キャンセルすると破棄されます。',
    more: 'その他の操作', paste: 'ペースト', close: '閉じる', placeholder: 'テキストを入力またはペースト',
    title: 'DSH デスクトップ入力',
    draft: '下書き', sample: 'D S H の A P I を開く。',
    copy: '下書きをコピー', permission: '挿入にはアクセシビリティの許可が必要です。', settings: '設定を開く',
    unsupported: '入力欄を選択してからパネルを開き直してください。', protected: 'この欄は保護されています。',
    changed: '挿入先が変わりました。新しい位置で開き直してください。', uncertain: '挿入結果を確認してから再試行してください。',
    merge: '略語をまとめる', insert: '挿入', ready: 'Enter で挿入 · Shift+Enter で改行',
    skipped: '用語集を取得できないため、略語の結合をスキップしました。', unchanged: 'まとめられる略語はありません。',
    unconfirmed: '入力欄未確認', compatibleReady: 'Enter で挿入 · 1 行のみ',
    hidden: 'このアプリの入力欄を認識できません。プラグイン設定でそのまま挿入できるようにするか、下書きを手動でコピーしてください。',
    multiline: '入力欄を認識できないときに挿入できるのは 1 行だけです。先に改行を削除してください。',
    posted: 'このテキストはアプリに渡しましたが、挿入されたか確認できません。先に元の入力欄を確認してください。入力または音声入力で置き換わり、Enter でもう一度挿入します。',
  },
  de: {
    manual: 'Der Entwurf lässt sich nicht auf einmal einfügen. Bitte manuell kopieren.',
    cloud: 'Beim Stoppen geht die Aufnahme an den gewählten Cloud-Dienst. Beim Abbrechen wird sie verworfen.',
    more: 'Weitere Aktionen', paste: 'Einfügen', close: 'Schließen', placeholder: 'Text eingeben oder einfügen',
    title: 'DSH Desktop-Eingabe',
    draft: 'Entwurf', sample: 'Die A P I von D S H öffnen.',
    copy: 'Entwurf kopieren', permission: 'Zum Einfügen Zugriff auf Bedienungshilfen erlauben.', settings: 'Einstellungen öffnen',
    unsupported: 'In ein Textfeld klicken und erneut öffnen.', protected: 'Dieses Feld ist geschützt.',
    changed: 'Ziel geändert. Am neuen Ort erneut öffnen.', uncertain: 'Vor dem nächsten Versuch das Ergebnis im Ziel prüfen.',
    merge: 'Kürzel verbinden', insert: 'Text einfügen', ready: 'Enter zum Einfügen · Shift+Enter für eine neue Zeile',
    skipped: 'Glossar nicht verfügbar. Kürzel wurden übersprungen.', unchanged: 'Keine passenden Kürzel.',
    unconfirmed: 'Feld nicht bestätigt', compatibleReady: 'Enter zum Einfügen · Nur eine Zeile',
    hidden: 'Das Textfeld dieser App wird nicht erkannt. Erlauben Sie das Einfügen trotzdem in den Plugin-Einstellungen oder kopieren Sie den Entwurf manuell.',
    multiline: 'Wird das Textfeld nicht erkannt, lässt sich nur eine Zeile einfügen. Entfernen Sie zuerst die Zeilenumbrüche.',
    posted: 'Dieser Text wurde bereits an die App übergeben, das Einfügen ließ sich aber nicht bestätigen. Prüfen Sie zuerst das ursprüngliche Feld. Tippen oder Diktieren ersetzt ihn, Enter fügt ihn erneut ein.',
  },
  es: {
    manual: 'No se puede insertar todo el borrador de una vez. Cópialo manualmente.',
    cloud: 'Al detener el dictado, se enviará el audio al servicio en la nube elegido. Cancela para descartarlo.',
    more: 'Más acciones', paste: 'Pegar', close: 'Cerrar', placeholder: 'Escribe o pega texto',
    title: 'Entrada de escritorio de DSH',
    draft: 'Borrador', sample: 'Abrir la A P I de D S H.',
    copy: 'Copiar borrador', permission: 'Permite el acceso a Accesibilidad para insertar texto.', settings: 'Abrir ajustes',
    unsupported: 'Selecciona un campo de texto y vuelve a abrir el panel.', protected: 'Campo protegido.',
    changed: 'El destino cambió. Vuelve a abrir el panel allí.', uncertain: 'Comprueba si el texto se insertó antes de repetir.',
    merge: 'Unir siglas', insert: 'Insertar texto', ready: 'Enter para insertar · Shift+Enter para un salto de línea',
    skipped: 'Glosario no disponible. Se omitió la unión de siglas.', unchanged: 'No hay siglas que unir.',
    unconfirmed: 'Campo sin confirmar', compatibleReady: 'Enter para insertar · Solo una línea',
    hidden: 'No se detecta el campo de texto de esta app. Permite insertar de todos modos en los ajustes del complemento o copia el borrador manualmente.',
    multiline: 'Si no se detecta el campo de texto, solo se puede insertar una línea. Hay que quitar antes los saltos de línea.',
    posted: 'Este texto ya se entregó a la app, pero no se pudo confirmar la inserción. Conviene revisar antes el campo original. Escribir o dictar lo reemplaza; Enter lo inserta de nuevo.',
  },
  fr: {
    manual: 'Impossible d’insérer le brouillon en une seule fois. Copiez-le manuellement.',
    cloud: 'Arrêter la dictée envoie cet enregistrement au service cloud choisi. Annulez pour le supprimer.',
    more: 'Autres actions', paste: 'Coller', close: 'Fermer', placeholder: 'Saisir ou coller du texte',
    title: 'Saisie de bureau DSH',
    draft: 'Brouillon', sample: 'Ouvrir l’A P I de D S H.',
    copy: 'Copier le brouillon', permission: 'Autorisez l’accès à Accessibilité pour insérer du texte.', settings: 'Ouvrir les réglages',
    unsupported: 'Cliquez dans un champ de texte, puis rouvrez le panneau.', protected: 'Ce champ est protégé.',
    changed: 'La destination a changé. Rouvrez le panneau à cet endroit.', uncertain: 'Vérifiez le résultat avant de réessayer.',
    merge: 'Regrouper les sigles', insert: 'Insérer le texte', ready: 'Entrée pour insérer · Maj+Entrée pour aller à la ligne',
    skipped: 'Glossaire indisponible. Les sigles n’ont pas été regroupés.', unchanged: 'Aucun sigle à regrouper.',
    unconfirmed: 'Champ non confirmé', compatibleReady: 'Entrée pour insérer · Une seule ligne',
    hidden: 'Le champ de texte de cette app n’est pas détecté. Autorisez l’insertion malgré tout dans les réglages du plugin ou copiez le brouillon manuellement.',
    multiline: 'Si le champ de texte n’est pas détecté, une seule ligne peut être insérée. Supprimez d’abord les retours à la ligne.',
    posted: 'Ce texte a déjà été transmis à l’app, mais son insertion n’a pas pu être confirmée. Vérifiez d’abord le champ d’origine. Saisir ou dicter le remplace ; Entrée l’insère de nouveau.',
  },
  pt: {
    manual: 'Não foi possível inserir tudo de uma vez. Copie o rascunho manualmente.',
    cloud: 'Ao parar o ditado, o áudio será enviado ao serviço de nuvem escolhido. Cancele para descartá-lo.',
    more: 'Mais ações', paste: 'Colar', close: 'Fechar', placeholder: 'Digite ou cole texto',
    title: 'Entrada no desktop DSH',
    draft: 'Rascunho', sample: 'Abrir a A P I do D S H.',
    copy: 'Copiar rascunho', permission: 'Permita o acesso à Acessibilidade para inserir texto.', settings: 'Abrir ajustes',
    unsupported: 'Selecione um campo de texto e reabra o painel.', protected: 'Campo protegido.',
    changed: 'O destino mudou. Reabra o painel no novo local.', uncertain: 'Verifique se o texto foi inserido antes de tentar de novo.',
    merge: 'Unir siglas', insert: 'Inserir texto', ready: 'Enter para inserir · Shift+Enter para uma nova linha',
    skipped: 'Glossário indisponível. A junção de siglas foi ignorada.', unchanged: 'Não há siglas para unir.',
    unconfirmed: 'Campo não confirmado', compatibleReady: 'Enter para inserir · Só uma linha',
    hidden: 'O campo de texto deste app não foi detectado. Permita inserir mesmo assim nos ajustes do plug-in ou copie o rascunho manualmente.',
    multiline: 'Sem detectar o campo de texto, só é possível inserir uma linha. Remova antes as quebras de linha.',
    posted: 'Este texto já foi entregue ao app, mas não foi possível confirmar a inserção. Verifique antes o campo original. Digitar ou ditar o substitui; Enter o insere de novo.',
  },
  ru: {
    manual: 'Не удаётся вставить весь черновик за один раз. Скопируйте его вручную.',
    cloud: 'При остановке диктовки запись будет отправлена в выбранный облачный сервис. При отмене она удаляется.',
    more: 'Другие действия', paste: 'Вставить', close: 'Закрыть', placeholder: 'Введите или вставьте текст',
    title: 'Ввод текста DSH',
    draft: 'Черновик', sample: 'Открыть A P I для D S H.',
    copy: 'Скопировать черновик', permission: 'Разрешите универсальный доступ для вставки текста.', settings: 'Открыть настройки',
    unsupported: 'Выберите поле ввода и снова откройте панель.', protected: 'Поле защищено.',
    changed: 'Место вставки изменилось. Снова откройте панель.', uncertain: 'Перед повтором проверьте, вставлен ли текст.',
    merge: 'Объединить буквы', insert: 'Вставить текст', ready: 'Enter для вставки · Shift+Enter для переноса строки',
    skipped: 'Словарь недоступен. Объединение аббревиатур пропущено.', unchanged: 'Нет подходящих аббревиатур.',
    unconfirmed: 'Поле не подтверждено', compatibleReady: 'Enter для вставки · Только одна строка',
    hidden: 'Поле ввода этого приложения не распознано. Разрешите вставку в таких случаях в настройках плагина или скопируйте черновик вручную.',
    multiline: 'Если поле ввода не распознано, вставить можно только одну строку. Сначала уберите переносы строк.',
    posted: 'Этот текст уже передан приложению, но подтвердить вставку не удалось. Сначала проверьте исходное поле. Ввод или диктовка заменит его, Enter вставит ещё раз.',
  },
}

function pickLanguage(tags: readonly string[]): Language {
  return tags.map(tag => tag.split(/[-_]/)[0].toLowerCase())
    .find((code): code is Language => Object.hasOwn(labels, code)) ?? 'en'
}

export function resolveLanguage(preference: string | null | undefined, fallback: readonly string[]): Language {
  if (typeof preference === 'string' && preference.trim()) return pickLanguage([preference.trim()])
  return pickLanguage(fallback)
}

export function labelsFor(language: Language): Labels {
  return labels[language]
}
