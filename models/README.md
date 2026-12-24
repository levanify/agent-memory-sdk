# Models

## The reranker

Not in this folder. When it is switched on, [src/core/cross-encoder.ts](../src/core/cross-encoder.ts) fetches [ettin-reranker-68m-v1](https://huggingface.co/cross-encoder/ettin-reranker-68m-v1) at a fixed commit and checks every file. It is published under the Apache 2.0 licence.

## The word table

`words.bin` holds one vector of 256 numbers for each of the 29,528 word pieces in `words.txt`. The meaning of a text is the average of its pieces, so search by meaning needs no network, no key and no neural runtime. [src/core/meaning.ts](../src/core/meaning.ts) reads it.

It is made by [build.mjs](build.mjs) from [potion-base-8M](https://huggingface.co/minishlab/potion-base-8M) (revision `bf8b056651a2c21b8d2565580b8569da283cab23`) by [Minish Lab](https://github.com/MinishLab/model2vec), rounded to 8 bits. The model is distilled from [bge-base-en-v1.5](https://huggingface.co/BAAI/bge-base-en-v1.5). Both are published under the MIT licence. Model2Vec is copyright (c) 2024 Thomas van Dongen.

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
