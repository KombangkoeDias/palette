BUILD := build
APP := $(BUILD)/Palette Mac.app
MACOS := $(APP)/Contents/MacOS
RESOURCES := $(APP)/Contents/Resources
HOST := $(BUILD)/palette-native-host
LOGO := ../public/logo.png
ICONSET := $(BUILD)/AppIcon.iconset
ICNS := $(BUILD)/AppIcon.icns
SWIFT_SOURCES := Sources/Spaces.swift Sources/Slots.swift Sources/Windows.swift Sources/Bridge.swift Sources/App.swift Sources/main.swift
HOST_SOURCES := Sources/Spaces.swift Sources/Slots.swift Sources/NativeHost.swift

.PHONY: all clean

all: $(MACOS)/PaletteMac $(HOST)

$(MACOS)/PaletteMac: $(SWIFT_SOURCES) Info.plist $(LOGO) $(ICNS)
	mkdir -p "$(MACOS)" "$(RESOURCES)"
	cp Info.plist "$(APP)/Contents/Info.plist"
	cp "$(LOGO)" "$(RESOURCES)/MenuBarIcon.png"
	cp "$(ICNS)" "$(RESOURCES)/AppIcon.icns"
	swiftc -O -o "$(MACOS)/PaletteMac" $(SWIFT_SOURCES) -framework AppKit -framework ApplicationServices
	codesign --force --deep --sign - --identifier com.palette.mac "$(APP)"

$(ICNS): $(LOGO)
	rm -rf "$(ICONSET)"
	mkdir -p "$(ICONSET)" "$(BUILD)"
	sips -z 16 16 "$(LOGO)" --out "$(ICONSET)/icon_16x16.png" >/dev/null
	sips -z 32 32 "$(LOGO)" --out "$(ICONSET)/icon_16x16@2x.png" >/dev/null
	sips -z 32 32 "$(LOGO)" --out "$(ICONSET)/icon_32x32.png" >/dev/null
	sips -z 64 64 "$(LOGO)" --out "$(ICONSET)/icon_32x32@2x.png" >/dev/null
	sips -z 128 128 "$(LOGO)" --out "$(ICONSET)/icon_128x128.png" >/dev/null
	sips -z 256 256 "$(LOGO)" --out "$(ICONSET)/icon_128x128@2x.png" >/dev/null
	sips -z 256 256 "$(LOGO)" --out "$(ICONSET)/icon_256x256.png" >/dev/null
	sips -z 512 512 "$(LOGO)" --out "$(ICONSET)/icon_256x256@2x.png" >/dev/null
	sips -z 512 512 "$(LOGO)" --out "$(ICONSET)/icon_512x512.png" >/dev/null
	sips -z 1024 1024 "$(LOGO)" --out "$(ICONSET)/icon_512x512@2x.png" >/dev/null
	iconutil -c icns "$(ICONSET)" -o "$(ICNS)"

$(HOST): $(HOST_SOURCES)
	mkdir -p "$(BUILD)"
	swiftc -O -o "$(HOST)" $(HOST_SOURCES) -framework AppKit

clean:
	rm -rf "$(BUILD)"
