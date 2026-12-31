BUILD := build
APP := $(BUILD)/Palette Mac.app
MACOS := $(APP)/Contents/MacOS
HOST := $(BUILD)/palette-native-host
SWIFT_SOURCES := Sources/Spaces.swift Sources/Slots.swift Sources/Windows.swift Sources/Bridge.swift Sources/App.swift Sources/main.swift
HOST_SOURCES := Sources/Spaces.swift Sources/Slots.swift Sources/NativeHost.swift

.PHONY: all clean

all: $(MACOS)/PaletteMac $(HOST)

$(MACOS)/PaletteMac: $(SWIFT_SOURCES) Info.plist
	mkdir -p "$(MACOS)"
	cp Info.plist "$(APP)/Contents/Info.plist"
	swiftc -O -o "$(MACOS)/PaletteMac" $(SWIFT_SOURCES) -framework AppKit -framework ApplicationServices
	codesign --force --deep --sign - --identifier com.palette.mac "$(APP)"

$(HOST): $(HOST_SOURCES)
	mkdir -p "$(BUILD)"
	swiftc -O -o "$(HOST)" $(HOST_SOURCES) -framework AppKit

clean:
	rm -rf "$(BUILD)"
