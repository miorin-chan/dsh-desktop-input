interface Labels {
  title: string
  receiver: string
  select: string
  draft: string
  sample: string
  merge: string
  insert: string
  ready: string
  inserted: string
  stale: string
  review: string
  changes: string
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
    more: 'More actions', paste: 'Paste', close: 'Close', target: 'Test field', placeholder: 'Type or paste text',
    title: 'DSH Desktop Input · Sample glossary', receiver: 'Test field · Only this window receives text',
    select: 'Use current selection', draft: 'Draft', sample: 'Open the A P I for D S H.',
    merge: 'Join acronyms', insert: 'Insert into test field', ready: 'Enter to insert · Shift+Enter for a new line',
    inserted: 'Inserted. Select a position again to insert more.', stale: 'Position changed. Draft kept.',
    changes: 'Changes', unchanged: 'No acronyms to join.', review: 'Choose a change to undo or redo it',
  },
  zh: {
    more: '更多操作', paste: '粘贴', close: '关闭', target: '实验接收框', placeholder: '输入或粘贴文字',
    title: 'DSH 桌面输入 · 示例词库', receiver: '实验接收框 · 仅限此窗口',
    select: '使用当前选区', draft: '草稿', sample: '打开 D S H 的 A P I。',
    merge: '合并缩写', insert: '上屏到实验框', ready: 'Enter 上屏 · Shift+Enter 换行',
    inserted: '已插入，再次上屏前重新选位', stale: '位置失效，已留稿', review: '选择一处改动来撤回或恢复',
    changes: '改动', unchanged: '没有可合并的缩写',
  },
  ja: {
    more: 'その他の操作', paste: 'ペースト', close: '閉じる', target: 'テスト欄', placeholder: 'テキストを入力またはペースト',
    title: 'DSH デスクトップ入力 · サンプル用語集', receiver: 'テスト入力欄 · このウィンドウにのみ挿入されます',
    select: '現在の選択範囲を使用', draft: '下書き', sample: 'D S H の A P I を開く。',
    merge: '略語をまとめる', insert: 'テスト欄に挿入', ready: 'Enter で挿入 · Shift+Enter で改行',
    inserted: '挿入しました。次の位置を選択してください。', stale: '位置が変わりました。下書きは残っています。',
    changes: '変更', unchanged: 'まとめられる略語はありません。', review: '変更を選んで取り消しまたはやり直し',
  },
  de: {
    more: 'Weitere Aktionen', paste: 'Einfügen', close: 'Schließen', target: 'Testfeld', placeholder: 'Text eingeben oder einfügen',
    title: 'DSH Desktop-Eingabe · Beispielglossar', receiver: 'Testfeld · Text wird nur hier eingefügt',
    select: 'Aktuelle Auswahl verwenden', draft: 'Entwurf', sample: 'Die A P I von D S H öffnen.',
    merge: 'Kürzel verbinden', insert: 'Ins Testfeld einfügen', ready: 'Enter zum Einfügen · Shift+Enter für eine neue Zeile',
    inserted: 'Eingefügt. Wählen Sie die nächste Position aus.', stale: 'Position geändert. Der Entwurf bleibt erhalten.',
    changes: 'Änderungen', unchanged: 'Keine passenden Kürzel.', review: 'Änderung zum Rückgängigmachen oder Wiederholen auswählen',
  },
  es: {
    more: 'Más acciones', paste: 'Pegar', close: 'Cerrar', target: 'Campo de prueba', placeholder: 'Escribe o pega texto',
    title: 'Entrada de escritorio de DSH · Glosario de ejemplo', receiver: 'Campo de prueba · Solo se inserta texto aquí',
    select: 'Usar selección actual', draft: 'Borrador', sample: 'Abrir la A P I de D S H.',
    merge: 'Unir siglas', insert: 'Insertar en el campo de prueba', ready: 'Enter para insertar · Shift+Enter para un salto de línea',
    inserted: 'Texto insertado. Elija otra posición para volver a insertar.', stale: 'La posición cambió. Se conservó el borrador.',
    changes: 'Cambios', unchanged: 'No hay siglas que unir.', review: 'Elija un cambio para deshacerlo o rehacerlo',
  },
  fr: {
    more: 'Autres actions', paste: 'Coller', close: 'Fermer', target: 'Champ de test', placeholder: 'Saisir ou coller du texte',
    title: 'Saisie de bureau DSH · Glossaire d’exemple', receiver: 'Champ de test · Le texte est inséré ici uniquement',
    select: 'Utiliser la sélection actuelle', draft: 'Brouillon', sample: 'Ouvrir l’A P I de D S H.',
    merge: 'Regrouper les sigles', insert: 'Insérer dans le champ de test', ready: 'Entrée pour insérer · Maj+Entrée pour aller à la ligne',
    inserted: 'Texte inséré. Sélectionnez une nouvelle position.', stale: 'Position modifiée. Brouillon conservé.',
    changes: 'Modifications', unchanged: 'Aucun sigle à regrouper.', review: 'Choisissez une modification pour l’annuler ou la rétablir',
  },
  pt: {
    more: 'Mais ações', paste: 'Colar', close: 'Fechar', target: 'Campo de teste', placeholder: 'Digite ou cole texto',
    title: 'Entrada no desktop DSH · Glossário de exemplo', receiver: 'Campo de teste · O texto é inserido apenas aqui',
    select: 'Usar seleção atual', draft: 'Rascunho', sample: 'Abrir a A P I do D S H.',
    merge: 'Unir siglas', insert: 'Inserir no campo de teste', ready: 'Enter para inserir · Shift+Enter para uma nova linha',
    inserted: 'Texto inserido. Escolha outra posição para inserir novamente.', stale: 'A posição mudou. O rascunho foi mantido.',
    changes: 'Alterações', unchanged: 'Não há siglas para unir.', review: 'Escolha uma alteração para desfazê-la ou refazê-la',
  },
  ru: {
    more: 'Другие действия', paste: 'Вставить', close: 'Закрыть', target: 'Тестовое поле', placeholder: 'Введите или вставьте текст',
    title: 'Ввод текста DSH · Пример словаря', receiver: 'Тестовое поле · Текст вставляется только сюда',
    select: 'Использовать выделение', draft: 'Черновик', sample: 'Открыть A P I для D S H.',
    merge: 'Объединить буквы', insert: 'Вставить в тестовое поле', ready: 'Enter для вставки · Shift+Enter для переноса строки',
    inserted: 'Текст вставлен. Выберите позицию для следующей вставки.', stale: 'Позиция изменилась. Черновик сохранён.',
    changes: 'Изменения', unchanged: 'Нет подходящих аббревиатур.', review: 'Выберите изменение, чтобы отменить или повторить его',
  },
}

export function localize(languages: string[]) {
  const language = languages.map(tag => tag.split('-')[0].toLowerCase())
    .find((code): code is Language => Object.hasOwn(labels, code)) ?? 'en'
  return labels[language]
}
