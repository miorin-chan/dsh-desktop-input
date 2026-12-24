interface Labels {
  title: string
  receiver: string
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
  target: string
  placeholder: string
}

type Language = 'en' | 'zh' | 'ja' | 'de' | 'es' | 'fr' | 'pt' | 'ru'

const labels: Record<Language, Labels> = {
  en: {
    cloud: 'Stopping dictation sends this recording to the selected cloud service. Cancel to discard it.',
    more: 'More actions', paste: 'Paste', close: 'Close', target: 'Test field', placeholder: 'Type or paste text',
    title: 'DSH Desktop Input', receiver: 'Test field · Only this window receives text',
    draft: 'Draft', sample: 'Open the A P I for D S H.',
    merge: 'Join acronyms', insert: 'Insert into test field', ready: 'Enter to insert · Shift+Enter for a new line',
    skipped: 'Glossary unavailable. Acronym merging was skipped.', unchanged: 'No acronyms to join.',
  },
  zh: {
    cloud: '停止听写后，本次录音将发送给所选云端服务。取消听写可丢弃录音。',
    more: '更多操作', paste: '粘贴', close: '关闭', target: '实验接收框', placeholder: '输入或粘贴文字',
    title: 'DSH 桌面输入', receiver: '实验接收框 · 仅限此窗口',
    draft: '草稿', sample: '打开 D S H 的 A P I。',
    merge: '合并缩写', insert: '上屏到实验框', ready: 'Enter 上屏 · Shift+Enter 换行',
    skipped: '无法读取术语设置，已跳过缩写合并。',
    unchanged: '没有可合并的缩写',
  },
  ja: {
    cloud: '停止すると録音が選択したクラウドサービスに送信されます。キャンセルすると破棄されます。',
    more: 'その他の操作', paste: 'ペースト', close: '閉じる', target: 'テスト欄', placeholder: 'テキストを入力またはペースト',
    title: 'DSH デスクトップ入力', receiver: 'テスト入力欄 · このウィンドウにのみ挿入されます',
    draft: '下書き', sample: 'D S H の A P I を開く。',
    merge: '略語をまとめる', insert: 'テスト欄に挿入', ready: 'Enter で挿入 · Shift+Enter で改行',
    skipped: '用語集を取得できないため、略語の結合をスキップしました。', unchanged: 'まとめられる略語はありません。',
  },
  de: {
    cloud: 'Beim Stoppen geht die Aufnahme an den gewählten Cloud-Dienst. Beim Abbrechen wird sie verworfen.',
    more: 'Weitere Aktionen', paste: 'Einfügen', close: 'Schließen', target: 'Testfeld', placeholder: 'Text eingeben oder einfügen',
    title: 'DSH Desktop-Eingabe', receiver: 'Testfeld · Text wird nur hier eingefügt',
    draft: 'Entwurf', sample: 'Die A P I von D S H öffnen.',
    merge: 'Kürzel verbinden', insert: 'Ins Testfeld einfügen', ready: 'Enter zum Einfügen · Shift+Enter für eine neue Zeile',
    skipped: 'Glossar nicht verfügbar. Kürzel wurden übersprungen.', unchanged: 'Keine passenden Kürzel.',
  },
  es: {
    cloud: 'Al detener el dictado, se enviará el audio al servicio en la nube elegido. Cancela para descartarlo.',
    more: 'Más acciones', paste: 'Pegar', close: 'Cerrar', target: 'Campo de prueba', placeholder: 'Escribe o pega texto',
    title: 'Entrada de escritorio de DSH', receiver: 'Campo de prueba · Solo se inserta texto aquí',
    draft: 'Borrador', sample: 'Abrir la A P I de D S H.',
    merge: 'Unir siglas', insert: 'Insertar en el campo de prueba', ready: 'Enter para insertar · Shift+Enter para un salto de línea',
    skipped: 'Glosario no disponible. Se omitió la unión de siglas.', unchanged: 'No hay siglas que unir.',
  },
  fr: {
    cloud: 'Arrêter la dictée envoie cet enregistrement au service cloud choisi. Annulez pour le supprimer.',
    more: 'Autres actions', paste: 'Coller', close: 'Fermer', target: 'Champ de test', placeholder: 'Saisir ou coller du texte',
    title: 'Saisie de bureau DSH', receiver: 'Champ de test · Le texte est inséré ici uniquement',
    draft: 'Brouillon', sample: 'Ouvrir l’A P I de D S H.',
    merge: 'Regrouper les sigles', insert: 'Insérer dans le champ de test', ready: 'Entrée pour insérer · Maj+Entrée pour aller à la ligne',
    skipped: 'Glossaire indisponible. Les sigles n’ont pas été regroupés.', unchanged: 'Aucun sigle à regrouper.',
  },
  pt: {
    cloud: 'Ao parar o ditado, o áudio será enviado ao serviço de nuvem escolhido. Cancele para descartá-lo.',
    more: 'Mais ações', paste: 'Colar', close: 'Fechar', target: 'Campo de teste', placeholder: 'Digite ou cole texto',
    title: 'Entrada no desktop DSH', receiver: 'Campo de teste · O texto é inserido apenas aqui',
    draft: 'Rascunho', sample: 'Abrir a A P I do D S H.',
    merge: 'Unir siglas', insert: 'Inserir no campo de teste', ready: 'Enter para inserir · Shift+Enter para uma nova linha',
    skipped: 'Glossário indisponível. A junção de siglas foi ignorada.', unchanged: 'Não há siglas para unir.',
  },
  ru: {
    cloud: 'При остановке диктовки запись будет отправлена в выбранный облачный сервис. При отмене она удаляется.',
    more: 'Другие действия', paste: 'Вставить', close: 'Закрыть', target: 'Тестовое поле', placeholder: 'Введите или вставьте текст',
    title: 'Ввод текста DSH', receiver: 'Тестовое поле · Текст вставляется только сюда',
    draft: 'Черновик', sample: 'Открыть A P I для D S H.',
    merge: 'Объединить буквы', insert: 'Вставить в тестовое поле', ready: 'Enter для вставки · Shift+Enter для переноса строки',
    skipped: 'Словарь недоступен. Объединение аббревиатур пропущено.', unchanged: 'Нет подходящих аббревиатур.',
  },
}

export function localize(languages: string[]) {
  const language = languages.map(tag => tag.split('-')[0].toLowerCase())
    .find((code): code is Language => Object.hasOwn(labels, code)) ?? 'en'
  return labels[language]
}
