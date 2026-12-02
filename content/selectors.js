// Все селекторы и константы панели «Задать вопрос». Вёрстка YouTube меняется без предупреждения —
// при поломке править только этот файл. Подробности: docs/ask-panel-notes.md
(function (root) {
  root.YTIS = root.YTIS || {};
  root.YTIS.SEL = {
    // кнопка «Задать вопросы» в описании под видео
    entryButton: 'ytd-watch-metadata #structured-description .you-chat-entrypoint-button button',
    entryButtonFallback: 'ytd-watch-metadata .you-chat-entrypoint-button button',
    panel: 'ytd-engagement-panel-section-list-renderer[target-id="PAyouchat"]',
    panelVisibilityAttr: 'visibility',
    panelExpanded: 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED',
    panelHidden: 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN',
    closeButton: '#visibility-button button',
    input: 'form.chatInputViewModelChatInputForm textarea, textarea.chatInputViewModelChatInput',
    answer: 'markdown-div',
    timestampLink: 'a.ytwMarkdownDivTimestamp, a[href*="t="]',
    busy: '[aria-busy="true"]',
  };
})(globalThis);
