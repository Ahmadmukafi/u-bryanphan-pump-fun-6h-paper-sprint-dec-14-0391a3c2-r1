# Pump.fun 6H Paper Sprint bot

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/Ahmadmukafi/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2-r1/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/Ahmadmukafi/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2-r1/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)

A deterministic paper-trading bot for make.fun's pumpfun-replay harness.
It waits for selective momentum confirmation before entering a bonding
curve: sustained buy-flow dominance across many distinct buyers, real SOL
depth in the curve, and price holding near its high well above its low,
confirmed on separate slots. Positions are small and capped by the
reserve-size limit, one attempt per coin, with take-profit, stop-loss,
trailing, momentum-fade and time exits. Entries stop late in the 6-hour
window and everything is flattened before it ends. No network, no clock,
no randomness: the same replay always produces the same orders.
