import { makeDeck, calculateBlackjackHand } from '../../shared/cards.js';

class BlackjackGame {
    constructor() {
        this.reset();
    }

    reset() {
        this.deck = makeDeck();
        this.playerHands = new Map(); // playerID -> cards[]
        this.dealerHand = [];
        this.gameState = 'waiting'; // waiting, playing, finished
        this.currentPlayer = null;
    }

    addPlayer(playerId) {
        if (this.gameState === 'waiting') {
            this.playerHands.set(playerId, []);
            return true;
        }
        return false;
    }

    removePlayer(playerId) {
        return this.playerHands.delete(playerId);
    }

    startGame() {
        if (this.playerHands.size === 0) return false;

        // Deal initial cards
        this.gameState = 'playing';
        // Deal two cards to each player
        for (const playerId of this.playerHands.keys()) {
            const hand = [];
            hand.push(this.deck.pop());
            hand.push(this.deck.pop());
            this.playerHands.set(playerId, hand);
        }
        // Deal two cards to dealer
        this.dealerHand = [this.deck.pop(), this.deck.pop()];
        
        // Set first player as current
        this.currentPlayer = Array.from(this.playerHands.keys())[0];
        return true;
    }

    hit(playerId) {
        if (this.gameState !== 'playing' || playerId !== this.currentPlayer) return false;
        
        const hand = this.playerHands.get(playerId);
        hand.push(this.deck.pop());
        
        // Check for bust
        if (calculateBlackjackHand(hand) > 21) {
            this.nextPlayer();
        }
        
        return true;
    }

    stand(playerId) {
        if (this.gameState !== 'playing' || playerId !== this.currentPlayer) return false;
        this.nextPlayer();
        return true;
    }

    nextPlayer() {
        const players = Array.from(this.playerHands.keys());
        const currentIndex = players.indexOf(this.currentPlayer);
        
        if (currentIndex === players.length - 1) {
            // All players finished, dealer's turn
            this.dealerPlay();
        } else {
            this.currentPlayer = players[currentIndex + 1];
        }
    }

    dealerPlay() {
        // Dealer must hit on 16 and below, stand on 17 and above
        while (calculateBlackjackHand(this.dealerHand) < 17) {
            this.dealerHand.push(this.deck.pop());
        }
        this.gameState = 'finished';
    }

    getGameState(playerId) {
        return {
            playerHand: this.playerHands.get(playerId),
            dealerHand: this.gameState === 'finished' ? this.dealerHand : [this.dealerHand[0]], // Only show first dealer card during play
            currentPlayer: this.currentPlayer,
            gameState: this.gameState,
            results: this.gameState === 'finished' ? this.getResults() : null
        };
    }

    getResults() {
        const dealerScore = calculateBlackjackHand(this.dealerHand);
        const results = new Map();

        for (const [playerId, hand] of this.playerHands) {
            const playerScore = calculateBlackjackHand(hand);
            
            if (playerScore > 21) {
                results.set(playerId, 'bust');
            } else if (dealerScore > 21) {
                results.set(playerId, 'win');
            } else if (playerScore > dealerScore) {
                results.set(playerId, 'win');
            } else if (playerScore < dealerScore) {
                results.set(playerId, 'lose');
            } else {
                results.set(playerId, 'push');
            }
        }

        return Object.fromEntries(results);
    }
}

export function registerBlackjack({ io, app }) {
    const game = new BlackjackGame();
    
    io.on('connection', (socket) => {
        const playerId = socket.id;
        game.addPlayer(playerId);

        // Send initial game state
        socket.emit('init', {
            playerId: playerId,
            gameState: game.getGameState(playerId)
        });

        socket.on('start', () => {
            if (game.startGame()) {
                // Broadcast updated state to all players
                io.sockets.forEach((clientSocket) => {
                    clientSocket.emit('update', {
                        gameState: game.getGameState(clientSocket.id)
                    });
                });
            }
        });

        socket.on('hit', () => {
            if (game.hit(playerId)) {
                // Broadcast updated state to all players
                io.sockets.forEach((clientSocket) => {
                    clientSocket.emit('update', {
                        gameState: game.getGameState(clientSocket.id)
                    });
                });
            }
        });

        socket.on('stand', () => {
            if (game.stand(playerId)) {
                // Broadcast updated state to all players
                io.sockets.forEach((clientSocket) => {
                    clientSocket.emit('update', {
                        gameState: game.getGameState(clientSocket.id)
                    });
                });
            }
        });

        socket.on('reset', () => {
            game.reset();
            // Broadcast updated state to all players
            io.sockets.forEach((clientSocket) => {
                clientSocket.emit('update', {
                    gameState: game.getGameState(clientSocket.id)
                });
            });
        });

        socket.on('disconnect', () => {
            game.removePlayer(playerId);
            // Notify remaining players if someone disconnects
            io.sockets.forEach((clientSocket) => {
                clientSocket.emit('update', {
                    gameState: game.getGameState(clientSocket.id)
                });
            });
        });
    });

    // End of registerBlackjack
}
