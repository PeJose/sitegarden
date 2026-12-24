// The one rule for the phone layout: narrow, or a touch screen as low as a phone held sideways. Shared with the server, so no DOM here.
export const PHONE_W = 760, PHONE_H = 500
export const isPhone = (w: number, h = Infinity, coarse = false) => w < PHONE_W || (coarse && h < PHONE_H)
export const PHONE_QUERY = `(max-width: ${PHONE_W - 0.02}px), ((pointer: coarse) and (max-height: ${PHONE_H - 0.02}px))` // .02: a zoomed page has fractional sizes
export const SIDEWAYS_QUERY = `(orientation: landscape) and (max-height: ${PHONE_H - 0.02}px)`
