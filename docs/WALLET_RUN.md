# Wallet-driven run

The seven sandbox steps of the web app, sent from the QoreX wallet by an independent tester against the
current deployment (sandbox vault `0x125E27…C85DC9`). [PROOF.md](PROOF.md) is produced by a script; every
transaction here was approved by hand in the wallet. Select **Testnet** in the explorer.

| Step | What happened | Result | Explorer | EVM hash |
|---|---|---|---|---|
| 1 | Create a sandbox | accepted | [open](https://explore.qore.network/tx/C73F1A31F1568DE5A3537148177D9FA5CE4B5F5A166BE6E5BEAE16E29E9AFFCB) | `0x3512bdac86a5108174a07f69314f81a51a3c008c8496db880b625b93e9b4cec9` |
| 2 | Enroll an ML-DSA-87 key with a 1 QOR deposit | accepted | [open](https://explore.qore.network/tx/13A5DF0AA23D25D52BEEF29AEAD4689F49C96D19E8E6B9494A6860C7BF30CE9F) | `0xa8378ca745695e267664b99d92eb837dfc7a63b8c18b4bd40946350421cee46f` |
| 3 | Ordinary key spends 0.02 QOR at level 0 | accepted | [open](https://explore.qore.network/tx/23E64BD38CC36CA3C5FA294A4A1CE411B603EAE068E8614B5CDE6384103954C4) | `0x2c3926a2af036b02a9c7e7ab9505325315e0ff14dd1280a688e1326ce2c4e8a5` |
| 4 | Reveal the drill key (level 0 to 1) | accepted | [open](https://explore.qore.network/tx/0EFDA85F68A219B18D4BA3F9E3820C0A504CA8EF4885B90F42F00AA9FDD32DB7) | `0xab23d0c93cb7c7cce5c39628b71ac2a86a61f600c0645ff5e286e94a2cd0c030` |
| 5 | Ordinary key tries 0.1 QOR at level 1 | **refused** | [open](https://explore.qore.network/tx/6EC379549E80EA782AFFE21C82F93C05250A679F4322C1FB20C1B132BFD9AC03) | `0x44f2ae4cf8533ebf5866362bb1bc9a0c61f696e77812674ca0931256877bf4d1` |
| 6 | Canary key signs (level 1 to 2) | accepted | [open](https://explore.qore.network/tx/9BC7621AF694F3366DD0508F1153C669CA717730799CA13C00CF4CE53E036CCC) | `0x4ef56469ccf27468a658589416f6be48c2a2bedf340fe55fcf7b584f05c77bc5` |
| 7 | ML-DSA-87 key spends 0.3 QOR at level 2 | accepted | [open](https://explore.qore.network/tx/DDEEC7CB5EC1963F4BF20CEBF53B4A2E6F12EEEBB6EBC6B40DB6FE5B50E52813) | `0x8c9f1556723b598dc59bde51f0c3f0c428599dad96b06d42e0c315af2968e341` |

Step 5 is the refusal the ladder exists for: at level 1 the ordinary key's cap is 0.05 QOR per day, so 0.1 QOR is refused.
