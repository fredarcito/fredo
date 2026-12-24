# Makes Fredo's voices half as big: each big weight of Supertonic 3 is kept as float16 and goes
# back to float32 as it loads, so it is as fast and sounds the same.
#   python half.py <supertonic-3 folder> <new folder>      (needs onnx and numpy)
# The result is what packages/hub/src/voices.ts downloads. Its license (OpenRAIL-M) asks that
# whoever changes a file says so: that is NOTICE.txt.
import os
import shutil
import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

src, dst = sys.argv[1:3]
os.makedirs(f'{dst}/onnx', exist_ok=True)
for name in ('duration_predictor', 'text_encoder', 'vector_estimator', 'vocoder'):
    model = onnx.load(f'{src}/onnx/{name}.onnx')
    graph = model.graph
    inputs = {i.name for i in graph.input}
    weights, casts = [], []
    for tensor in graph.initializer:
        values = numpy_helper.to_array(tensor)
        if tensor.data_type != TensorProto.FLOAT or values.size < 1024 or tensor.name in inputs or np.abs(values).max() > 60000:
            weights.append(tensor)
            continue
        weights.append(numpy_helper.from_array(values.astype(np.float16), f'{tensor.name}_half'))
        casts.append(helper.make_node('Cast', [f'{tensor.name}_half'], [tensor.name], to=TensorProto.FLOAT, name=f'{tensor.name}_cast'))
    nodes = list(graph.node)
    del graph.initializer[:], graph.node[:]
    graph.initializer.extend(weights)
    graph.node.extend(casts + nodes)
    onnx.save(model, f'{dst}/onnx/{name}.onnx')
for name in ('tts.json', 'unicode_indexer.json'):
    shutil.copy(f'{src}/onnx/{name}', f'{dst}/onnx/{name}')
shutil.copytree(f'{src}/voice_styles', f'{dst}/voice_styles', dirs_exist_ok=True)
shutil.copy(f'{src}/LICENSE', f'{dst}/LICENSE')
with open(f'{dst}/NOTICE.txt', 'w') as notice:
    notice.write('''Supertonic 3, by Supertone Inc. https://huggingface.co/Supertone/supertonic-3
License: BigScience Open RAIL-M (LICENSE). Its use restrictions (Attachment A) also bind whoever uses these files.
Changed by Fredo (packages/desktop/voice/half.py): the weights in onnx/*.onnx are stored as float16. The rest is as published.
''')
