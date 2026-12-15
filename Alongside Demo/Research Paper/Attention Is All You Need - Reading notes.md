# Attention Is All You Need

Reading notes on Vaswani et al. (2017), using the page numbers in the [arXiv v7 PDF](https://arxiv.org/pdf/1706.03762v7). Save the PDF beside this note as `Attention Is All You Need.pdf`, then open the note in Live Preview. The first page gives a reading guide, with more detailed notes on pages 3, 4, 5, 6 and 8.

<!-- margin:v1 example-transformer-reading right 49 center -->

[[Attention Is All You Need.pdf]]

<!-- margin:note 1 -->
<!-- mp-at:0,1850 -->
**What the paper changes**

The Transformer replaces recurrence and convolution with attention for mixing information across positions. It keeps a separate feed-forward network at each position.

<!-- mp-at:0,5250 -->
**Why it matters**

During training, known target tokens let the decoder process positions in parallel under a causal mask. At generation time, it still predicts one token at a time.
<!-- margin:/note -->

<!-- margin:other-note 1 -->
<!-- mp-at:0,1850 -->
**Read with two questions**

- Where do queries, keys and values come from in each attention block?
- What gets cheaper, and what gets more expensive, as sequences grow?

<!-- mp-at:0,5300 -->
**Reading order**

1. Trace the encoder and decoder on page 3.
2. Work through the attention equation on page 4.
3. Compare the translation scores and training costs on page 8.
<!-- margin:/note -->

<!-- margin:note 3 -->
<!-- mp-at:0,1700 -->
**Trace the source sentence**

The encoder lets each source position attend to all source positions. Its final outputs supply the keys and values for the decoder's cross-attention.

<!-- mp-at:0,5250 -->
**Trace the target prefix**

Masked self-attention mixes earlier target positions. Cross-attention then lets those decoder states query the encoded source.
<!-- margin:/note -->

<!-- margin:other-note 3 -->
<!-- mp-at:0,1700 -->
**Read the arrows**

The cross-attention block receives queries from the decoder and keys and values from the encoder. Which sequence determines the number of output rows?

<!-- mp-at:0,5250 -->
**Check your understanding**

If position 4 predicts the next token, which target positions can its attention see? Which source positions can it see?
<!-- margin:/note -->

<!-- margin:note 4 -->
<!-- mp-at:0,1050 -->
**Read the equation**

Score each query against the keys. Divide the scores by the square root of the key dimension, apply softmax across keys, then use those weights to combine values.

<!-- mp-at:0,4850 -->
**Why scale the scores?**

With independent, unit-variance query and key components, dot-product variance grows with key size. Scaling helps keep softmax away from saturation.
<!-- margin:/note -->

<!-- margin:other-note 4 -->
<!-- mp-at:0,1050 -->
**Work one example**

If both keys score equally, their values are averaged. Mask one key and the other receives all the weight. Work out both cases before reading on.

<!-- mp-at:0,4850 -->
**Why multiple heads?**

Each head has its own learned projections. Concatenation and a final projection let the model combine what those different heads retrieve.
<!-- margin:/note -->

<!-- margin:note 5 -->
<!-- mp-at:0,2600 -->
**Three uses of attention**

Encoder self-attention mixes source tokens. Decoder self-attention mixes the visible target prefix. Cross-attention reads from the source using decoder queries.
<!-- margin:/note -->

<!-- margin:other-note 5 -->
<!-- mp-at:0,2600 -->
**Shape check**

For a source of 7 tokens and a target prefix of 4 tokens, cross-attention has a 4 × 7 score matrix per head. Which axis should softmax normalize?
<!-- margin:/note -->

<!-- margin:note 6 -->
<!-- mp-at:0,2700 -->
**Order and cost**

Positional signals give attention information about token order. Dense self-attention lets distant positions interact in one layer, but the number of pairwise scores grows quadratically with sequence length.
<!-- margin:/note -->

<!-- margin:other-note 6 -->
<!-- mp-at:0,2700 -->
**Read Table 1 carefully**

Separate the longest path between positions, the number of sequential steps, and the total work in a layer. Which quantity best explains faster training on parallel hardware?
<!-- margin:/note -->

<!-- margin:note 8 -->
<!-- mp-at:0,1650 -->
**What the results support**

The large Transformer reports 28.4 BLEU on WMT14 English–German and 41.8 on English–French. The comparison pairs translation scores with estimated training cost.
<!-- margin:/note -->

<!-- margin:other-note 8 -->
<!-- mp-at:0,1650 -->
**Compare like with like**

Check which baselines are ensembles and which are single models. A translation benchmark can show an advantage on these tasks. It leaves long-context scaling as a separate question.
<!-- margin:/note -->

<!-- margin:end -->
