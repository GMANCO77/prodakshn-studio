// Лица на кадрах — Apple Vision, встроен в macOS, ничего не ставит. Нужен сборщику студии: «Авто» ставит
// быстрые вставки туда, где лица нет (editor/src/studio/insert-placement.ts).
//
// Сборка (один раз, из корня проекта; сборщик и кнопка «Обновить сборщик» собирают сами):
//   swiftc -O tools/faces.swift -o tools/bin/faces
// Запуск:
//   tools/bin/faces <кадр1> [<кадр2> …]
// Печатает JSON: по списку рамок на каждый кадр, рамка — [x, y, ширина, высота] в долях кадра от левого верхнего угла.
// Кадр, который не открылся, — пустой список (вставка тогда встанет на прежнее место).
import CoreGraphics
import Foundation
import ImageIO
import Vision

// Типы названы явно: без этого часть версий Swift не может выбрать деление (Double или CGFloat) и не собирает файл.
func round4(_ v: CGFloat) -> Double { (Double(v) * 10000).rounded() / 10000 }

func faces(_ path: String) -> [[Double]] {
    guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return [] }
    let request = VNDetectFaceRectanglesRequest()
    do { try VNImageRequestHandler(cgImage: image, options: [:]).perform([request]) } catch { return [] }
    return (request.results ?? []).filter { $0.confidence >= 0.5 }.map { face in
        let b = face.boundingBox  // у Vision начало снизу слева
        return [round4(b.minX), round4(1 - b.maxY), round4(b.width), round4(b.height)]
    }
}

let result = CommandLine.arguments.dropFirst().map(faces)
let data = try! JSONSerialization.data(withJSONObject: result, options: [])
FileHandle.standardOutput.write(data)
FileHandle.standardOutput.write("\n".data(using: .utf8)!)
