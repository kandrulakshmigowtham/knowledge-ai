// pending and processing mean the item is still being worked on and will change by itself.
export const isBusyStatus = (status) => status === 'pending' || status === 'processing';
