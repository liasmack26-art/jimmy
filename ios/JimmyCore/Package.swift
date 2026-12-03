// swift-tools-version:5.9
// Reine Logik ohne UI (Modelle, SSE, Zeitachse, Mindmap-Layout).
// Die App bindet dieselben Dateien direkt ein, hier laufen nur die Tests (`swift test`).
import PackageDescription

let package = Package(
    name: "JimmyCore",
    platforms: [.macOS(.v14), .iOS(.v17)],
    products: [.library(name: "JimmyCore", targets: ["JimmyCore"])],
    targets: [
        .target(name: "JimmyCore", path: "Sources/JimmyCore"),
        .testTarget(name: "JimmyCoreTests", dependencies: ["JimmyCore"], path: "Tests/JimmyCoreTests",
                    resources: [.copy("Fixtures")])
    ]
)
