// shared/cards.js
export const SUITS = ["♠", "♥", "♦", "♣"];
export const RANKS = ["2","3","4","5","6","7","8","9","T","J","Q","K","A"];

export function makeDeck(shuffle=true){
  const d = [];
  for (const s of SUITS) for (const r of RANKS) d.push(r + s);
  if (shuffle) shuffleInPlace(d);
  return d;
}

export function shuffleInPlace(arr){
  for (let i = arr.length - 1; i > 0; i--){
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function isRed(card){ return card && (card.includes("♥") || card.includes("♦")); }
