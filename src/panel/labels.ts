export interface Labels {
  title: string
  copy: string
  copied: string
  copyFailed: string
  singleLine: string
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
  terms: string
  previousTerm: string
  nextTerm: string
  applyTerms: string
  ignoreTerm: string
  termsChanged: string
  termsUnavailable: string
  corrections: string
  correctionsTimeout: string
  correctionsFailed: string
  numerals: string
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
}

export type Language = 'en' | 'zh' | 'ja' | 'de' | 'es' | 'fr' | 'pt' | 'ru'

const labels: Record<Language, Labels> = {
  en: {
    copied: 'Copied.', copyFailed: 'Copy failed. Select the text and press Ctrl+C.',
    singleLine: 'Only one line can be inserted here. Remove line breaks or copy the draft.',
    manual: 'Insertion is unavailable here. Copy the draft manually.',
    cloud: 'Stopping dictation sends this recording to the selected cloud service. Cancel to discard it.',
    more: 'More actions', paste: 'Paste', close: 'Close', placeholder: 'Type or paste text',
    title: 'DSH Desktop Input',
    draft: 'Draft', sample: 'Open the A P I for D S H.',
    copy: 'Copy draft', permission: 'Allow Accessibility access to insert text.', settings: 'Open Settings',
    unsupported: 'Reopen the panel in a supported text field or copy the draft.', protected: 'This field is protected.',
    changed: 'The destination changed. Reopen the panel at the new position.', uncertain: 'Check the destination before trying again. Insertion could not be verified.',
    merge: 'Join acronyms', insert: 'Insert text', ready: 'Enter to insert · Shift+Enter for a new line',
    terms: 'Term suggestions', applyTerms: 'Apply selected', ignoreTerm: 'Ignore once',
    previousTerm: 'Previous suggestion', nextTerm: 'Next suggestion',
    termsChanged: 'Glossary updated. Review the suggestions again.',
    termsUnavailable: 'Term suggestions are unavailable.',
    corrections: 'Personal dictation corrections',
    correctionsTimeout: 'The model timed out. Only personal dictation corrections were kept.',
    correctionsFailed: 'The model failed. Only personal dictation corrections were kept.',
    numerals: 'Chinese numerals',
    skipped: 'Glossary unavailable. Acronym merging was skipped.', unchanged: 'No acronyms to join.',
    unconfirmed: 'Field not confirmed', compatibleReady: 'Enter to insert · Single line only',
    hidden: 'Can’t detect this app’s text field. Allow inserting anyway in the plugin settings, or copy the draft manually.',
    multiline: 'Only a single line can be inserted when the text field can’t be detected. Remove the line breaks first.',
  },
  zh: {
    copied: '已复制。', copyFailed: '复制失败，请选中文字后按 Ctrl+C。',
    singleLine: '此处只能上屏单行，请去掉换行或复制草稿。',
    manual: '此处无法直接上屏，请手动复制草稿。',
    cloud: '停止听写后，本次录音将发送给所选云端服务。取消听写可丢弃录音。',
    more: '更多操作', paste: '粘贴', close: '关闭', placeholder: '输入或粘贴文字',
    title: 'DSH 桌面输入',
    draft: '草稿', sample: '打开 D S H 的 A P I。',
    copy: '复制草稿', permission: '允许辅助功能访问后才能上屏。', settings: '打开设置',
    unsupported: '请在支持的输入框中重新唤起浮窗，或手动复制草稿。', protected: '此处受保护，无法上屏。',
    changed: '目标已变动，请在新位置重新唤起浮窗。', uncertain: '无法确认是否已写入，请先检查原位置，避免重复。',
    merge: '合并缩写', insert: '上屏', ready: 'Enter 上屏 · Shift+Enter 换行',
    terms: '术语建议', applyTerms: '应用所选', ignoreTerm: '忽略本次',
    previousTerm: '上一处建议', nextTerm: '下一处建议',
    termsChanged: '词库已更新，重新核对建议。',
    termsUnavailable: '暂时无法校对术语。',
    corrections: '个人听写纠错',
    correctionsTimeout: '模型超时，仅保留个人听写纠错。',
    correctionsFailed: '模型润色失败，仅保留个人听写纠错。',
    numerals: '中文数字转写',
    skipped: '无法读取术语设置，已跳过缩写合并。',
    unchanged: '没有可合并的缩写',
    unconfirmed: '未确认输入框', compatibleReady: 'Enter 上屏 · 仅支持单行',
    hidden: '识别不到此应用的输入框。可在插件设置中允许仍然上屏，或手动复制草稿。',
    multiline: '识别不到输入框时只能上屏单行，请先去掉换行。',
  },
  ja: {
    copied: 'コピーしました。', copyFailed: 'コピーできませんでした。テキストを選択し、Ctrl+C を押してください。',
    singleLine: 'ここには 1 行のみ挿入できます。改行を削除するか、下書きをコピーしてください。',
    manual: 'ここには挿入できません。手動でコピーしてください。',
    cloud: '停止すると録音が選択したクラウドサービスに送信されます。キャンセルすると破棄されます。',
    more: 'その他の操作', paste: 'ペースト', close: '閉じる', placeholder: 'テキストを入力またはペースト',
    title: 'DSH デスクトップ入力',
    draft: '下書き', sample: 'D S H の A P I を開く。',
    copy: '下書きをコピー', permission: '挿入にはアクセシビリティの許可が必要です。', settings: '設定を開く',
    unsupported: '対応する入力欄で開き直すか、下書きをコピーしてください。', protected: 'この欄は保護されています。',
    changed: '挿入先が変わりました。新しい位置で開き直してください。', uncertain: '挿入結果を確認してから再試行してください。',
    merge: '略語をまとめる', insert: '挿入', ready: 'Enter で挿入 · Shift+Enter で改行',
    terms: '用語の候補', applyTerms: '選択した候補を適用', ignoreTerm: '今回のみ無視',
    previousTerm: '前の候補', nextTerm: '次の候補',
    termsChanged: '用語集が更新されました。候補をもう一度確認してください。',
    termsUnavailable: '現在、用語の候補を表示できません。',
    corrections: '個人用の音声入力訂正',
    correctionsTimeout: '時間切れのため、個人用の訂正のみを残しました。',
    correctionsFailed: '推敲に失敗し、個人用の訂正のみを残しました。',
    numerals: '漢数字の数字変換',
    skipped: '用語集を取得できないため、略語の結合をスキップしました。', unchanged: 'まとめられる略語はありません。',
    unconfirmed: '入力欄未確認', compatibleReady: 'Enter で挿入 · 1 行のみ',
    hidden: 'このアプリの入力欄を認識できません。プラグイン設定でそのまま挿入できるようにするか、下書きを手動でコピーしてください。',
    multiline: '入力欄を認識できないときに挿入できるのは 1 行だけです。先に改行を削除してください。',
  },
  de: {
    copied: 'Kopiert.', copyFailed: 'Kopieren fehlgeschlagen. Text markieren und Strg+C drücken.',
    singleLine: 'Hier lässt sich nur eine Zeile einfügen. Zeilenumbrüche entfernen oder den Entwurf kopieren.',
    manual: 'Einfügen ist hier nicht möglich. Bitte manuell kopieren.',
    cloud: 'Beim Stoppen geht die Aufnahme an den gewählten Cloud-Dienst. Beim Abbrechen wird sie verworfen.',
    more: 'Weitere Aktionen', paste: 'Einfügen', close: 'Schließen', placeholder: 'Text eingeben oder einfügen',
    title: 'DSH Desktop-Eingabe',
    draft: 'Entwurf', sample: 'Die A P I von D S H öffnen.',
    copy: 'Entwurf kopieren', permission: 'Zum Einfügen Zugriff auf Bedienungshilfen erlauben.', settings: 'Einstellungen öffnen',
    unsupported: 'In einem unterstützten Textfeld erneut öffnen oder den Entwurf kopieren.', protected: 'Dieses Feld ist geschützt.',
    changed: 'Ziel geändert. Am neuen Ort erneut öffnen.', uncertain: 'Vor dem nächsten Versuch das Ergebnis im Ziel prüfen.',
    merge: 'Kürzel verbinden', insert: 'Text einfügen', ready: 'Enter zum Einfügen · Shift+Enter für eine neue Zeile',
    terms: 'Begriffsvorschläge', applyTerms: 'Auswahl anwenden', ignoreTerm: 'Einmal ignorieren',
    previousTerm: 'Vorheriger Vorschlag', nextTerm: 'Nächster Vorschlag',
    termsChanged: 'Das Glossar wurde aktualisiert. Prüfen Sie die Vorschläge erneut.',
    termsUnavailable: 'Begriffsvorschläge sind derzeit nicht verfügbar.',
    corrections: 'Persönliche Diktatkorrekturen',
    correctionsTimeout: 'Zeitlimit erreicht. Nur persönliche Diktatkorrekturen wurden beibehalten.',
    correctionsFailed: 'Modellfehler. Nur persönliche Diktatkorrekturen wurden beibehalten.',
    numerals: 'Chinesische Zahlwörter',
    skipped: 'Glossar nicht verfügbar. Kürzel wurden übersprungen.', unchanged: 'Keine passenden Kürzel.',
    unconfirmed: 'Feld nicht bestätigt', compatibleReady: 'Enter zum Einfügen · Nur eine Zeile',
    hidden: 'Das Textfeld dieser App wird nicht erkannt. Erlauben Sie das Einfügen trotzdem in den Plugin-Einstellungen oder kopieren Sie den Entwurf manuell.',
    multiline: 'Wird das Textfeld nicht erkannt, lässt sich nur eine Zeile einfügen. Entfernen Sie zuerst die Zeilenumbrüche.',
  },
  es: {
    copied: 'Copiado.', copyFailed: 'No se pudo copiar. Selecciona el texto y pulsa Ctrl+C.',
    singleLine: 'Aquí solo se puede insertar una línea. Quita los saltos de línea o copia el borrador.',
    manual: 'No se puede insertar aquí. Copia el borrador manualmente.',
    cloud: 'Al detener el dictado, se enviará el audio al servicio en la nube elegido. Cancela para descartarlo.',
    more: 'Más acciones', paste: 'Pegar', close: 'Cerrar', placeholder: 'Escribe o pega texto',
    title: 'Entrada de escritorio de DSH',
    draft: 'Borrador', sample: 'Abrir la A P I de D S H.',
    copy: 'Copiar borrador', permission: 'Permite el acceso a Accesibilidad para insertar texto.', settings: 'Abrir ajustes',
    unsupported: 'Abre el panel en un campo compatible o copia el borrador.', protected: 'Campo protegido.',
    changed: 'El destino cambió. Vuelve a abrir el panel allí.', uncertain: 'Comprueba si el texto se insertó antes de repetir.',
    merge: 'Unir siglas', insert: 'Insertar texto', ready: 'Enter para insertar · Shift+Enter para un salto de línea',
    terms: 'Sugerencias de términos', applyTerms: 'Aplicar selección', ignoreTerm: 'Omitir una vez',
    previousTerm: 'Sugerencia anterior', nextTerm: 'Sugerencia siguiente',
    termsChanged: 'Se actualizó el glosario. Revise las sugerencias de nuevo.',
    termsUnavailable: 'Las sugerencias de términos no están disponibles.',
    corrections: 'Correcciones personales de dictado',
    correctionsTimeout: 'Se agotó el tiempo. Solo se conservaron las correcciones personales.',
    correctionsFailed: 'Falló el modelo. Solo se conservaron las correcciones personales.',
    numerals: 'Numerales chinos',
    skipped: 'Glosario no disponible. Se omitió la unión de siglas.', unchanged: 'No hay siglas que unir.',
    unconfirmed: 'Campo sin confirmar', compatibleReady: 'Enter para insertar · Solo una línea',
    hidden: 'No se detecta el campo de texto de esta app. Permite insertar de todos modos en los ajustes del complemento o copia el borrador manualmente.',
    multiline: 'Si no se detecta el campo de texto, solo se puede insertar una línea. Hay que quitar antes los saltos de línea.',
  },
  fr: {
    copied: 'Texte copié.', copyFailed: 'Échec de la copie. Sélectionnez le texte et appuyez sur Ctrl+C.',
    singleLine: 'Une seule ligne peut être insérée ici. Supprimez les retours à la ligne ou copiez le brouillon.',
    manual: 'Insertion impossible ici. Copiez le brouillon manuellement.',
    cloud: 'Arrêter la dictée envoie cet enregistrement au service cloud choisi. Annulez pour le supprimer.',
    more: 'Autres actions', paste: 'Coller', close: 'Fermer', placeholder: 'Saisir ou coller du texte',
    title: 'Saisie de bureau DSH',
    draft: 'Brouillon', sample: 'Ouvrir l’A P I de D S H.',
    copy: 'Copier le brouillon', permission: 'Autorisez l’accès à Accessibilité pour insérer du texte.', settings: 'Ouvrir les réglages',
    unsupported: 'Rouvrez le panneau dans un champ compatible ou copiez le brouillon.', protected: 'Ce champ est protégé.',
    changed: 'La destination a changé. Rouvrez le panneau à cet endroit.', uncertain: 'Vérifiez le résultat avant de réessayer.',
    merge: 'Regrouper les sigles', insert: 'Insérer le texte', ready: 'Entrée pour insérer · Maj+Entrée pour aller à la ligne',
    terms: 'Suggestions de termes', applyTerms: 'Appliquer la sélection', ignoreTerm: 'Ignorer une fois',
    previousTerm: 'Suggestion précédente', nextTerm: 'Suggestion suivante',
    termsChanged: 'Le glossaire a été mis à jour. Vérifiez à nouveau les suggestions.',
    termsUnavailable: 'Les suggestions de termes sont indisponibles.',
    corrections: 'Corrections personnelles de dictée',
    correctionsTimeout: 'Délai dépassé. Seules les corrections personnelles ont été conservées.',
    correctionsFailed: 'Échec du modèle. Seules les corrections personnelles ont été conservées.',
    numerals: 'Nombres chinois',
    skipped: 'Glossaire indisponible. Les sigles n’ont pas été regroupés.', unchanged: 'Aucun sigle à regrouper.',
    unconfirmed: 'Champ non confirmé', compatibleReady: 'Entrée pour insérer · Une seule ligne',
    hidden: 'Le champ de texte de cette app n’est pas détecté. Autorisez l’insertion malgré tout dans les réglages du plugin ou copiez le brouillon manuellement.',
    multiline: 'Si le champ de texte n’est pas détecté, une seule ligne peut être insérée. Supprimez d’abord les retours à la ligne.',
  },
  pt: {
    copied: 'Copiado.', copyFailed: 'Falha ao copiar. Selecione o texto e pressione Ctrl+C.',
    singleLine: 'Aqui só é possível inserir uma linha. Remova as quebras de linha ou copie o rascunho.',
    manual: 'Não é possível inserir aqui. Copie o rascunho manualmente.',
    cloud: 'Ao parar o ditado, o áudio será enviado ao serviço de nuvem escolhido. Cancele para descartá-lo.',
    more: 'Mais ações', paste: 'Colar', close: 'Fechar', placeholder: 'Digite ou cole texto',
    title: 'Entrada no desktop DSH',
    draft: 'Rascunho', sample: 'Abrir a A P I do D S H.',
    copy: 'Copiar rascunho', permission: 'Permita o acesso à Acessibilidade para inserir texto.', settings: 'Abrir ajustes',
    unsupported: 'Reabra o painel em um campo compatível ou copie o rascunho.', protected: 'Campo protegido.',
    changed: 'O destino mudou. Reabra o painel no novo local.', uncertain: 'Verifique se o texto foi inserido antes de tentar de novo.',
    merge: 'Unir siglas', insert: 'Inserir texto', ready: 'Enter para inserir · Shift+Enter para uma nova linha',
    terms: 'Sugestões de termos', applyTerms: 'Aplicar seleção', ignoreTerm: 'Ignorar uma vez',
    previousTerm: 'Sugestão anterior', nextTerm: 'Próxima sugestão',
    termsChanged: 'O glossário foi atualizado. Confira as sugestões novamente.',
    termsUnavailable: 'As sugestões de termos estão indisponíveis.',
    corrections: 'Correções pessoais de ditado',
    correctionsTimeout: 'Tempo esgotado. Apenas as correções pessoais foram mantidas.',
    correctionsFailed: 'O modelo falhou. Apenas as correções pessoais foram mantidas.',
    numerals: 'Numerais chineses',
    skipped: 'Glossário indisponível. A junção de siglas foi ignorada.', unchanged: 'Não há siglas para unir.',
    unconfirmed: 'Campo não confirmado', compatibleReady: 'Enter para inserir · Só uma linha',
    hidden: 'O campo de texto deste app não foi detectado. Permita inserir mesmo assim nos ajustes do plug-in ou copie o rascunho manualmente.',
    multiline: 'Sem detectar o campo de texto, só é possível inserir uma linha. Remova antes as quebras de linha.',
  },
  ru: {
    copied: 'Скопировано.', copyFailed: 'Не удалось скопировать. Выделите текст и нажмите Ctrl+C.',
    singleLine: 'Здесь можно вставить только одну строку. Удалите переносы строк или скопируйте черновик.',
    manual: 'Здесь вставка недоступна. Скопируйте черновик вручную.',
    cloud: 'При остановке диктовки запись будет отправлена в выбранный облачный сервис. При отмене она удаляется.',
    more: 'Другие действия', paste: 'Вставить', close: 'Закрыть', placeholder: 'Введите или вставьте текст',
    title: 'Ввод текста DSH',
    draft: 'Черновик', sample: 'Открыть A P I для D S H.',
    copy: 'Скопировать черновик', permission: 'Разрешите универсальный доступ для вставки текста.', settings: 'Открыть настройки',
    unsupported: 'Откройте панель в поддерживаемом поле или скопируйте черновик.', protected: 'Поле защищено.',
    changed: 'Место вставки изменилось. Снова откройте панель.', uncertain: 'Перед повтором проверьте, вставлен ли текст.',
    merge: 'Объединить буквы', insert: 'Вставить текст', ready: 'Enter для вставки · Shift+Enter для переноса строки',
    terms: 'Подсказки по терминам', applyTerms: 'Применить выбранное', ignoreTerm: 'Пропустить один раз',
    previousTerm: 'Предыдущая подсказка', nextTerm: 'Следующая подсказка',
    termsChanged: 'Глоссарий обновлён. Проверьте подсказки ещё раз.',
    termsUnavailable: 'Подсказки по терминам временно недоступны.',
    corrections: 'Личные исправления диктовки',
    correctionsTimeout: 'Время истекло. Сохранены только личные исправления.',
    correctionsFailed: 'Сбой модели. Сохранены только личные исправления.',
    numerals: 'Китайские числительные',
    skipped: 'Словарь недоступен. Объединение аббревиатур пропущено.', unchanged: 'Нет подходящих аббревиатур.',
    unconfirmed: 'Поле не подтверждено', compatibleReady: 'Enter для вставки · Только одна строка',
    hidden: 'Поле ввода этого приложения не распознано. Разрешите вставку в таких случаях в настройках плагина или скопируйте черновик вручную.',
    multiline: 'Если поле ввода не распознано, вставить можно только одну строку. Сначала уберите переносы строк.',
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
