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

export function getCardValue(card, game = 'blackjack') {
  if (!card) return 0;
  const rank = card.charAt(0);
  
  if (game === 'blackjack') {
    if (rank === 'A') return 11;
    if (['T', 'J', 'Q', 'K'].includes(rank)) return 10;
    return parseInt(rank);
  }
  
  return 0;
}

export function calculateBlackjackHand(hand) {
  let total = 0;
  let aces = 0;
  
  // First sum up all non-ace cards
  for (const card of hand) {
    if (card.charAt(0) === 'A') {
      aces++;
    } else {
      total += getCardValue(card, 'blackjack');
    }
  }
  
  // Then add aces, using 11 when possible and 1 when necessary to avoid bust
  for (let i = 0; i < aces; i++) {
    if (total + 11 <= 21) {
      total += 11;
    } else {
      total += 1;
    }
  }
  
  return total;
}
