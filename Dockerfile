# Backend image for Render (or any Docker host).
FROM eclipse-temurin:21-jdk AS build
WORKDIR /app
COPY src src
RUN javac -encoding UTF-8 -d build $(find src -name "*.java")

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /app/build build
COPY frontend frontend
EXPOSE 8080
CMD ["java", "-cp", "build", "ems.Main"]
