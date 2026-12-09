'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lilith', {
  getSystemStatus: () => ipcRenderer.invoke('lilith:get-system-status'),
  getPrivacyOverview: () => ipcRenderer.invoke('lilith:privacy-overview'),

  listConversations: () => ipcRenderer.invoke('lilith:conversations-list'),
  createConversation: () => ipcRenderer.invoke('lilith:conversations-create'),
  loadConversation: (conversationId) => ipcRenderer.invoke('lilith:conversations-load', { conversationId }),
  deleteConversation: (conversationId) => ipcRenderer.invoke('lilith:conversations-delete', { conversationId }),
  clearAllConversations: (confirmed) => ipcRenderer.invoke('lilith:conversations-clear-all', { confirmed }),

  listMemories: () => ipcRenderer.invoke('lilith:memory-list'),
  saveMemory: (payload) => ipcRenderer.invoke('lilith:memory-save', payload),
  deleteMemory: (id) => ipcRenderer.invoke('lilith:memory-delete', { id }),
  savePreference: (payload) => ipcRenderer.invoke('lilith:preference-save', payload),
  deletePreference: (id) => ipcRenderer.invoke('lilith:preference-delete', { id }),

  selectDocument: () => ipcRenderer.invoke('lilith:document-select'),

  sendChat: (payload) => ipcRenderer.invoke('lilith:chat-send', payload),
  stopChat: (requestId) => ipcRenderer.invoke('lilith:chat-stop', { requestId }),
  onChatChunk: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('lilith:chat-chunk', listener);
    return () => ipcRenderer.removeListener('lilith:chat-chunk', listener);
  }
});
