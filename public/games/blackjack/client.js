// Connect to Socket.IO
const socket = io('/blackjack');

// DOM Elements
const dealerHand = document.getElementById('dealer-hand');
const playerHand = document.getElementById('player-hand');
const dealerScore = document.getElementById('dealer-score');
const playerScore = document.getElementById('player-score');
const message = document.getElementById('message');
const startBtn = document.getElementById('start-btn');
const hitBtn = document.getElementById('hit-btn');
const standBtn = document.getElementById('stand-btn');
const resetBtn = document.getElementById('reset-btn');

let playerId = null;

// Socket.IO event handlers
socket.on('init', (data) => {
    playerId = data.playerId;
    updateGameState(data.gameState);
});

socket.on('update', (data) => {
    updateGameState(data.gameState);
});

// Button event handlers
startBtn.addEventListener('click', () => {
    socket.emit('start');
});

hitBtn.addEventListener('click', () => {
    socket.emit('hit');
});

standBtn.addEventListener('click', () => {
    socket.emit('stand');
});

resetBtn.addEventListener('click', () => {
    socket.emit('reset');
});

// Game state update handler
function updateGameState(gameState) {
    // Clear existing cards
    dealerHand.innerHTML = '';
    playerHand.innerHTML = '';
    
    // Update dealer's hand
    gameState.dealerHand.forEach(card => {
        dealerHand.appendChild(createCardElement(card));
    });

    // Update player's hand
    gameState.playerHand.forEach(card => {
        playerHand.appendChild(createCardElement(card));
    });

    // Update scores if game is finished
    if (gameState.gameState === 'finished') {
        dealerScore.textContent = `Score: ${calculateBlackjackHand(gameState.dealerHand)}`;
        playerScore.textContent = `Score: ${calculateBlackjackHand(gameState.playerHand)}`;
        
        // Show game results
        const result = gameState.results[playerId];
        showMessage(getResultMessage(result));
    } else {
        dealerScore.textContent = '';
        playerScore.textContent = `Score: ${calculateBlackjackHand(gameState.playerHand)}`;
    }

    // Update buttons based on game state
    updateControls(gameState);
}

// Import card utilities
import { isRed, calculateBlackjackHand } from '/shared/cards.js';

function createCardElement(card) {
    const cardDiv = document.createElement('div');
    cardDiv.className = 'card';
    cardDiv.classList.add(isRed(card) ? 'red' : 'black');
    cardDiv.textContent = card;
    return cardDiv;
}

function updateControls(gameState) {
    const isCurrentPlayer = gameState.currentPlayer === playerId;
    
    startBtn.disabled = gameState.gameState !== 'waiting';
    hitBtn.disabled = !isCurrentPlayer || gameState.gameState !== 'playing';
    standBtn.disabled = !isCurrentPlayer || gameState.gameState !== 'playing';
    resetBtn.disabled = gameState.gameState !== 'finished';
}

function showMessage(msg) {
    message.textContent = msg;
    message.style.display = msg ? 'block' : 'none';
}

function getResultMessage(result) {
    switch (result) {
        case 'win': return 'You win!';
        case 'lose': return 'Dealer wins!';
        case 'push': return 'Push - it\'s a tie!';
        case 'bust': return 'Bust! You went over 21!';
        default: return '';
    }
}
